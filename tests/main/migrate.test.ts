import { describe, expect, it } from "vitest";
import { openMemoryDatabase } from "@main/db/connection";
import {
  MigrationError,
  appliedMigrations,
  compareMigrationIds,
  migrate,
  pendingMigrations,
  validateMigrations,
  type Migration,
} from "@main/db/migrate";
import { MIGRATIONS, MIGRATION_GROUPS } from "@main/db/migrations";
import { RANGE_0400_0599_INSTANTS } from "@main/db/migrations/0500_compliance/0504_instant_shape";
import { ACCOUNTING_PERIODS_INSTANTS } from "@main/db/migrations/0500_compliance/0505_accounting_periods";
import {
  DATA_ISSUES_INSTANTS,
  RANGE_0600_0799_INSTANTS,
} from "@main/db/migrations/0700_aml/0703_instant_shape";
import { RANGE_0800_0999_INSTANTS } from "@main/db/migrations/0900_references/0902_instant_shape";
import { IMPORT_HELD_ROWS_INSTANTS } from "@main/db/migrations/1000_import/1003_import_held_rows";
import { RANGE_1000_1199_INSTANTS } from "@main/db/migrations/1100_insights/1103_instant_shape";
import {
  RANGE_1200_1299_GIVEN_INSTANTS,
  RANGE_1200_1299_INSTANTS,
} from "@main/db/migrations/1200_integrations/1233_instant_shape";
import { createMemoryLogger } from "@main/app/logger";

const tables = (db: ReturnType<typeof openMemoryDatabase>): string[] =>
  (
    db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
      )
      .all() as Array<{ name: string }>
  ).map((r) => r.name);

describe("migrations", () => {
  it("apply in order, once, and record what ran", () => {
    const db = openMemoryDatabase();
    const first = migrate(db, MIGRATIONS);
    expect(first.applied).toEqual(MIGRATIONS.map((m) => m.id));
    expect(appliedMigrations(db)).toEqual(MIGRATIONS.map((m) => m.id));
    const second = migrate(db, MIGRATIONS);
    expect(second.applied).toEqual([]);
    expect(tables(db)).toEqual(
      expect.arrayContaining([
        "app_meta",
        "firm",
        "settings",
        "users",
        "sessions",
        "invites",
        "sign_in_events",
        "clients",
        "client_services",
        "client_contacts",
        "audit_log",
        "data_issues",
        "notifications",
        "schema_migrations",
      ]),
    );
  });

  it("keep every domain inside its own number range, with core first", () => {
    for (const g of MIGRATION_GROUPS) {
      for (const m of g.migrations) {
        const n = Number(m.id.slice(0, 4));
        expect(
          n,
          `${m.id} is outside ${g.domain}’s range ${g.from}–${g.to}`,
        ).toBeGreaterThanOrEqual(g.from);
        expect(n).toBeLessThanOrEqual(g.to);
      }
    }
    const ranges = MIGRATION_GROUPS.map((g) => [g.from, g.to] as const);
    for (let i = 1; i < ranges.length; i++)
      expect(ranges[i][0]).toBeGreaterThan(ranges[i - 1][1]);
    expect(MIGRATIONS[0].id).toBe("0001_core");
    expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
  });

  it("roll back a migration that fails, leaving the database as it was", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const broken: Migration = {
      id: "0499_broken",
      up(d) {
        d.exec("CREATE TABLE half_done (id INTEGER PRIMARY KEY)");
        d.exec("INSERT INTO no_such_table VALUES (1)");
      },
    };
    expect(() => migrate(db, [...MIGRATIONS, broken])).toThrow(MigrationError);
    expect(tables(db)).not.toContain("half_done");
    expect(appliedMigrations(db)).not.toContain("0499_broken");
  });

  it("refuse a database that a newer version has migrated", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    db.prepare("INSERT INTO schema_migrations (id) VALUES (?)").run(
      "9999_from_the_future",
    );
    expect(() => migrate(db, MIGRATIONS)).toThrow(
      /newer version of AETERNA CRM/,
    );
  });

  it("refuse malformed and repeated ids, and two migrations with one number", () => {
    expect(() => validateMigrations([{ id: "core", up() {} }])).toThrow();
    expect(() =>
      validateMigrations([
        { id: "0401_a", up() {} },
        { id: "0401_a", up() {} },
      ]),
    ).toThrow(/twice/);
    expect(() =>
      validateMigrations([
        { id: "0401_a", up() {} },
        { id: "0401_b", up() {} },
      ]),
    ).toThrow(/share the number 0401/);
  });

  it("apply by id, character by character, whatever order a folder lists them in", () => {
    const ran: string[] = [];
    const m = (id: string): Migration => ({ id, up: () => void ran.push(id) });
    const db = openMemoryDatabase();
    migrate(db, ["0402_b_c", "0401_a_b", "1000_x", "0403_a"].map(m));
    expect(ran).toEqual(["0401_a_b", "0402_b_c", "0403_a", "1000_x"]);
    expect(["0401_z", "0401_a", "0400_b"].sort(compareMigrationIds)).toEqual([
      "0400_b",
      "0401_a",
      "0401_z",
    ]);
  });

  it("are listed oldest first in each domain’s folder", () => {
    for (const g of MIGRATION_GROUPS) {
      const ids = g.migrations.map((x) => x.id);
      expect(
        ids,
        `${g.domain}’s migrations/index.ts lists them out of order`,
      ).toEqual([...ids].sort(compareMigrationIds));
    }
  });

  it("check foreign keys for a table rebuild before committing it", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    db.prepare(
      "INSERT INTO clients (code, name) VALUES ('CL0001', 'Alder Ltd')",
    ).run();
    db.prepare(
      "INSERT INTO client_contacts (client_id, name) VALUES (1, 'Ann Alder')",
    ).run();
    const rebuild: Migration = {
      id: "0401_rebuild",
      foreignKeys: "off",
      up(d) {
        d.exec("DELETE FROM clients"); // would orphan the contact
      },
    };
    expect(() => migrate(db, [...MIGRATIONS, rebuild])).toThrow(MigrationError);
    expect(
      (db.prepare("SELECT count(*) AS n FROM clients").get() as { n: number })
        .n,
    ).toBe(1);
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
  });

  it("names the steps already applied when a later one fails, and lists pending ids (P1.21)", () => {
    const ok1: Migration = {
      id: "9001_one",
      up: (d) => d.exec("CREATE TABLE t1 (x INTEGER) STRICT"),
    };
    const ok2: Migration = {
      id: "9002_two",
      up: (d) => d.exec("CREATE TABLE t2 (x INTEGER) STRICT"),
    };
    const bad: Migration = {
      id: "9003_bad",
      up: () => {
        throw new Error("boom");
      },
    };
    const db = openMemoryDatabase();
    expect(pendingMigrations(db, [bad, ok2, ok1])).toEqual([
      "9001_one",
      "9002_two",
      "9003_bad",
    ]);
    let message = "";
    try {
      migrate(db, [ok1, ok2, bad]);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("9003_bad");
    expect(message).toContain("9001_one, 9002_two");
    expect(message).not.toContain("nothing was changed");
    expect(pendingMigrations(db, [ok1, ok2, bad])).toEqual(["9003_bad"]);
    try {
      migrate(db, [ok1, ok2, bad]);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toContain("step 9003_bad failed), so nothing was changed");
  });
});

/**
 * OD-9, GAP-SC-06: 0504_instant_shape gives every table of clients and
 * compliance (0400–0599) the triggers instantTriggers() writes, so a new
 * instant must be NULL or shaped 'YYYY-MM-DDTHH:MM:SS.mmmZ', and leaves the
 * rows already there alone.
 */
describe("the shape of new instants in clients and compliance", () => {
  const REFUSED = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/;
  const GOOD = "2026-10-20T15:36:18.992Z";
  const BAD = [
    "2026-10-20",
    "2026-10-20T15:36:18.992",
    "2026-10-20T15:36:18Z",
    "2026-02-30T00:00:00.000Z",
    "yesterday",
  ];
  const upTo = (id: string): typeof MIGRATIONS =>
    MIGRATIONS.filter((m) => compareMigrationIds(m.id, id) <= 0);
  type Db = ReturnType<typeof openMemoryDatabase>;
  const instantColumns = (db: Db, table: string): string[] =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
      .map((c) => c.name)
      .filter((n) => n.endsWith("_at"));
  const tableNames = (db: Db): string[] =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all() as string[];
  /** A made-up client, with the user who records things for it. */
  const practice = (db: Db): { client: number; other: number } => {
    db.prepare(
      "INSERT INTO users (id, username, name, role) VALUES (1, 'jobloggs', 'Jo Bloggs', 'partner')",
    ).run();
    const add = (code: string): number =>
      Number(
        db
          .prepare(
            "INSERT INTO clients (code, name, type, status) VALUES (?, ?, 'company', 'active')",
          )
          .run(code, `Made-up ${code} Ltd`).lastInsertRowid,
      );
    return { client: add("TC0001"), other: add("TC0002") };
  };

  it("names every *_at column of every table the range makes, and gives each table both triggers", () => {
    const before = openMemoryDatabase();
    migrate(before, upTo("0399_end"));
    const older = new Set(tableNames(before));
    // 0504 covers the tables made before it; a later table of the range makes its own pair.
    const db = openMemoryDatabase();
    migrate(db, upTo("0504_instant_shape"));
    const made = tableNames(db).filter(
      (t) => !older.has(t) && instantColumns(db, t).length > 0,
    );
    expect(Object.keys(RANGE_0400_0599_INSTANTS).sort()).toEqual(made);
    // The range adds no instant to a table of a lower range.
    for (const t of older) expect(instantColumns(db, t), t).toEqual(instantColumns(before, t));
    const triggers = db
      .prepare(
        "SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND name GLOB '*_instant_*'",
      )
      .all() as Array<{ name: string; tbl_name: string; sql: string }>;
    for (const table of made) {
      const columns = instantColumns(db, table);
      expect(RANGE_0400_0599_INSTANTS[table], table).toEqual(columns);
      const own = triggers
        .filter((t) => t.tbl_name === table)
        .sort((a, b) => a.name.localeCompare(b.name));
      expect(own.map((t) => t.name)).toEqual([
        `${table}_instant_insert`,
        `${table}_instant_update`,
      ]);
      expect(own[1].sql).toContain(
        `BEFORE UPDATE OF ${columns.join(", ")} ON ${table}`,
      );
    }
    // Later migrations keep them: no later range rebuilds these tables.
    const full = openMemoryDatabase();
    migrate(full, MIGRATIONS);
    const kept = full
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name GLOB '*_instant_*'")
      .pluck()
      .all() as string[];
    for (const table of made)
      expect(kept).toEqual(
        expect.arrayContaining([`${table}_instant_insert`, `${table}_instant_update`]),
      );
    // Every table the range makes after 0504 has its own pair for all its instants.
    const range = openMemoryDatabase();
    migrate(range, upTo("0599_end"));
    const later = tableNames(range).filter(
      (t) => !older.has(t) && !made.includes(t) && instantColumns(range, t).length > 0,
    );
    expect(later).toEqual(["accounting_periods"]);
    expect([...ACCOUNTING_PERIODS_INSTANTS]).toEqual(instantColumns(range, "accounting_periods"));
    for (const table of later) {
      const own = range
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND name GLOB '*_instant_*' ORDER BY name",
        )
        .all(table) as Array<{ name: string; sql: string }>;
      expect(own.map((t) => t.name)).toEqual([`${table}_instant_insert`, `${table}_instant_update`]);
      expect(own[1].sql).toContain(
        `BEFORE UPDATE OF ${instantColumns(range, table).join(", ")} ON ${table}`,
      );
      expect(kept).toEqual(
        expect.arrayContaining([`${table}_instant_insert`, `${table}_instant_update`]),
      );
    }
  });

  it("refuses a badly shaped instant on insert, in clients and in compliance, and takes a good one or NULL", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const { client, other } = practice(db);
    const name = (at: string, n: string) =>
      db
        .prepare(
          "INSERT INTO client_other_names (client_id, name, name_key, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(client, n, n.toLowerCase(), at);
    const link = (at: string) =>
      db
        .prepare(
          "INSERT INTO client_links (from_client_id, to_client_id, kind, updated_at) VALUES (?, ?, 'director_of', ?)",
        )
        .run(client, other, at);
    const deadline = (at: string, end: string) =>
      db
        .prepare(
          "INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, status, done_on, done_at) VALUES (?, 'accounts', ?, '2027-12-31', 'Made up for the test', 'filed', '2026-10-20', ?)",
        )
        .run(client, end, at);
    const mark = (at: string) =>
      db
        .prepare(
          "INSERT INTO onboarding_marks (client_id, requirement, status, created_at) VALUES (?, 'engagement_letter', 'provided', ?)",
        )
        .run(client, at);
    for (const bad of BAD) {
      expect(() => name(bad, "Trading Name"), bad).toThrow(REFUSED);
      expect(() => link(bad), bad).toThrow(REFUSED);
      expect(() => deadline(bad, "2026-03-31"), bad).toThrow(REFUSED);
      expect(() => mark(bad), bad).toThrow(REFUSED);
    }
    name(GOOD, "Trading Name");
    // An open deadline has no done_at: NULL is taken.
    db.prepare(
      "INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, done_at) VALUES (?, 'accounts', '2027-03-31', '2027-12-31', 'Made up for the test', NULL)",
    ).run(client);
    link(GOOD);
    deadline(GOOD, "2026-03-31");
    mark(GOOD);
    expect(
      db.prepare("SELECT done_at FROM deadlines ORDER BY period_end").pluck().all(),
    ).toEqual([GOOD, null]);
    // The NOW default is itself the stored shape.
    db.prepare(
      "INSERT INTO hmrc_submission_log (client_id, kind, submitted_on) VALUES (?, 'vat_return', '2026-10-26')",
    ).run(client);
    db.prepare(
      "INSERT INTO payroll_schemes (client_id, paye_reference) VALUES (?, '123/AB456')",
    ).run(client);
    expect(db.prepare("SELECT count(*) FROM hmrc_submission_log").pluck().get()).toBe(1);
    expect(db.prepare("SELECT count(*) FROM payroll_schemes").pluck().get()).toBe(1);
  });

  it("refuses changing an instant to a badly shaped one", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const { client } = practice(db);
    db.prepare(
      "INSERT INTO deadlines (id, client_id, kind, period_end, due_date, basis) VALUES (1, ?, 'accounts', '2026-03-31', '2026-12-31', 'Made up for the test')",
    ).run(client);
    db.prepare(
      "INSERT INTO sa_registrations (client_id) VALUES (?)",
    ).run(client);
    for (const bad of BAD) {
      expect(
        () =>
          db
            .prepare(
              "UPDATE deadlines SET status = 'filed', done_on = '2026-10-20', done_at = ? WHERE id = 1",
            )
            .run(bad),
        bad,
      ).toThrow(REFUSED);
      expect(
        () => db.prepare("UPDATE sa_registrations SET updated_at = ?").run(bad),
        bad,
      ).toThrow(REFUSED);
    }
    db.prepare(
      "UPDATE deadlines SET status = 'filed', done_on = '2026-10-20', done_at = ?, updated_at = ? WHERE id = 1",
    ).run(GOOD, GOOD);
    expect(db.prepare("SELECT done_at FROM deadlines").pluck().get()).toBe(GOOD);
  });

  it("leaves instants already written alone, and checks only the ones an update changes", () => {
    const db = openMemoryDatabase();
    migrate(db, upTo("0503_deadline_historic"));
    const { client } = practice(db);
    db.prepare(
      "INSERT INTO deadlines (id, client_id, kind, period_end, due_date, basis, status, done_on, done_at, created_at) VALUES (1, ?, 'accounts', '2026-03-31', '2026-12-31', 'From the workbook', 'filed', '2026-10-20', '2026-10-20', '2026-10-20 15:36:18')",
    ).run(client);
    db.prepare(
      "INSERT INTO onboarding_marks (client_id, requirement, status, updated_at) VALUES (?, 'engagement_letter', 'provided', 'last week')",
    ).run(client);
    const log = createMemoryLogger();
    migrate(db, MIGRATIONS, log);
    expect(
      log.lines.filter((l) => l.includes("Migration 0504_instant_shape:")),
    ).toEqual([
      expect.stringMatching(
        / WARN Migration 0504_instant_shape: 2 existing row\(s\) .* left as they are/,
      ),
    ]);
    expect(
      db.prepare("SELECT done_at, created_at FROM deadlines WHERE id = 1").get(),
    ).toEqual({ done_at: "2026-10-20", created_at: "2026-10-20 15:36:18" });
    expect(db.prepare("SELECT updated_at FROM onboarding_marks").pluck().get()).toBe("last week");

    // A change to other columns, or to another instant, leaves the old values alone.
    db.prepare(
      "UPDATE deadlines SET note = 'Checked', updated_at = ? WHERE id = 1",
    ).run(GOOD);
    db.prepare("UPDATE deadlines SET done_at = done_at WHERE id = 1").run();
    expect(
      db.prepare("SELECT note, done_at FROM deadlines WHERE id = 1").get(),
    ).toEqual({ note: "Checked", done_at: "2026-10-20" });
    // Changing one to another bad shape is refused; to a good one, taken.
    expect(() =>
      db.prepare("UPDATE deadlines SET done_at = '2026-10-21' WHERE id = 1").run(),
    ).toThrow(REFUSED);
    db.prepare("UPDATE deadlines SET done_at = ? WHERE id = 1").run(GOOD);
    expect(db.prepare("SELECT done_at FROM deadlines WHERE id = 1").pluck().get()).toBe(GOOD);

    const fresh = createMemoryLogger();
    migrate(openMemoryDatabase(), MIGRATIONS, fresh);
    expect(
      fresh.lines.filter((l) => l.includes("Migration 0504_instant_shape:")),
    ).toEqual([
      expect.stringMatching(/ INFO Migration 0504_instant_shape: 0 existing row\(s\)/),
    ]);
  });
});

/**
 * OD-9, GAP-SC-06: 0703_instant_shape gives every table of work and AML
 * (0600–0799) the triggers instantTriggers() writes, and remakes data_issues'
 * pair so that the status_at 0702 added is checked too; the rows already there
 * are left alone.
 */
describe("the shape of new instants in work and AML", () => {
  const REFUSED = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/;
  const GOOD = "2026-10-20T15:36:18.992Z";
  const BAD = [
    "2026-10-20",
    "2026-10-20T15:36:18.992",
    "2026-10-20T15:36:18Z",
    "2026-13-01T00:00:00.000Z",
    "yesterday",
  ];
  const upTo = (id: string): typeof MIGRATIONS =>
    MIGRATIONS.filter((m) => compareMigrationIds(m.id, id) <= 0);
  type Db = ReturnType<typeof openMemoryDatabase>;
  const instantColumns = (db: Db, table: string): string[] =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
      .map((c) => c.name)
      .filter((n) => n.endsWith("_at"));
  const tableNames = (db: Db): string[] =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all() as string[];
  const pair = (db: Db, table: string): Array<{ name: string; sql: string }> =>
    db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND name GLOB '*_instant_*' ORDER BY name",
      )
      .all(table) as Array<{ name: string; sql: string }>;
  /** A made-up client, with the user who records things for it. */
  const practice = (db: Db): number => {
    db.prepare(
      "INSERT INTO users (id, username, name, role) VALUES (1, 'jobloggs', 'Jo Bloggs', 'partner')",
    ).run();
    return Number(
      db
        .prepare(
          "INSERT INTO clients (code, name, type, status) VALUES ('TC0001', 'Made-up TC0001 Ltd', 'company', 'active')",
        )
        .run().lastInsertRowid,
    );
  };

  it("names every *_at column of every table the range makes, gives each both triggers, and remakes data_issues' pair", () => {
    const before = openMemoryDatabase();
    migrate(before, upTo("0599_end"));
    const older = new Set(tableNames(before));
    const db = openMemoryDatabase();
    migrate(db, upTo("0799_end"));
    const made = tableNames(db).filter(
      (t) => !older.has(t) && instantColumns(db, t).length > 0,
    );
    expect(Object.keys(RANGE_0600_0799_INSTANTS).sort()).toEqual(made);
    // The one instant the range adds to a lower range's table is data_issues.status_at.
    const grown = [...older].filter(
      (t) => instantColumns(db, t).join() !== instantColumns(before, t).join(),
    );
    expect(grown).toEqual(["data_issues"]);
    expect(instantColumns(db, "data_issues")).toEqual([...DATA_ISSUES_INSTANTS]);
    for (const table of [...made, "data_issues"]) {
      const columns = instantColumns(db, table);
      if (table !== "data_issues") expect(RANGE_0600_0799_INSTANTS[table], table).toEqual(columns);
      const own = pair(db, table);
      expect(own.map((t) => t.name)).toEqual([
        `${table}_instant_insert`,
        `${table}_instant_update`,
      ]);
      expect(own[1].sql).toContain(`BEFORE UPDATE OF ${columns.join(", ")} ON ${table}`);
    }
    // Later migrations keep them: no later range rebuilds these tables.
    const full = openMemoryDatabase();
    migrate(full, MIGRATIONS);
    for (const table of [...made, "data_issues"])
      expect(pair(full, table).map((t) => t.sql), table).toEqual(
        pair(db, table).map((t) => t.sql),
      );
  });

  it("refuses a badly shaped instant on insert, in work, AML and data_issues, and takes a good one or NULL", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const client = practice(db);
    const task = (at: string | null) =>
      db
        .prepare(
          "INSERT INTO tasks (client_id, title, status, done_at) VALUES (?, 'Chase the bank statements', ?, ?)",
        )
        .run(client, at === null ? "open" : "done", at);
    const invoice = (at: string, n: number) =>
      db
        .prepare(
          "INSERT INTO invoices (client_id, status, number, prefix, sequence, issued_at) VALUES (?, 'open', ?, 'INV-', ?, ?)",
        )
        .run(client, `INV-${n}`, n, at);
    const receipt = (at: string) =>
      db
        .prepare(
          "INSERT INTO receipts (client_id, received_on, amount_pence, created_at) VALUES (?, '2026-10-20', 12000, ?)",
        )
        .run(client, at);
    const wip = (at: string) =>
      db
        .prepare(
          "INSERT INTO wip_entries (client_id, entry_date, kind, description, value_pence, updated_at) VALUES (?, '2026-10-20', 'fee', 'Year-end accounts', 50000, ?)",
        )
        .run(client, at);
    const check = (at: string) =>
      db
        .prepare(
          "INSERT INTO aml_checks (client_id, checked_on, risk_level, outcome, review_due_on, created_at) VALUES (?, '2026-10-20', 'low', 'verified', '2027-10-20', ?)",
        )
        .run(client, at);
    const issue = (at: string, key: string) =>
      db
        .prepare(
          "INSERT INTO data_issues (dedupe_key, source, kind, title, status_at) VALUES (?, 'import', 'missing_value', 'Made-up issue', ?)",
        )
        .run(key, at);
    for (const bad of BAD) {
      expect(() => task(bad), bad).toThrow(REFUSED);
      expect(() => invoice(bad, 1), bad).toThrow(REFUSED);
      expect(() => receipt(bad), bad).toThrow(REFUSED);
      expect(() => wip(bad), bad).toThrow(REFUSED);
      expect(() => check(bad), bad).toThrow(REFUSED);
      expect(() => issue(bad, "made-up-1"), bad).toThrow(REFUSED);
    }
    task(GOOD);
    // An open task has no done_at: NULL is taken.
    task(null);
    const invoiceId = Number(invoice(GOOD, 1).lastInsertRowid);
    receipt(GOOD);
    wip(GOOD);
    check(GOOD);
    issue(GOOD, "made-up-1");
    expect(
      db.prepare("SELECT done_at FROM tasks ORDER BY id").pluck().all(),
    ).toEqual([GOOD, null]);
    // The NOW default is itself the stored shape.
    db.prepare(
      "INSERT INTO invoice_lines (invoice_id, position, description, net_pence) VALUES (?, 1, 'Year-end accounts', 50000)",
    ).run(invoiceId);
    expect(db.prepare("SELECT count(*) FROM invoice_lines").pluck().get()).toBe(1);
    expect(db.prepare("SELECT status_at FROM data_issues").pluck().get()).toBe(GOOD);
  });

  it("refuses changing an instant to a badly shaped one, data_issues.status_at among them", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const client = practice(db);
    db.prepare(
      "INSERT INTO invoices (id, client_id, status, number, prefix, sequence, issued_at) VALUES (1, ?, 'open', 'INV-1', 'INV-', 1, ?)",
    ).run(client, GOOD);
    db.prepare(
      "INSERT INTO data_issues (id, dedupe_key, source, kind, title) VALUES (1, 'made-up-1', 'import', 'missing_value', 'Made-up issue')",
    ).run();
    for (const bad of BAD) {
      expect(
        () =>
          db
            .prepare(
              "UPDATE invoices SET status = 'cancelled', cancelled_reason = 'Raised in error', cancelled_at = ? WHERE id = 1",
            )
            .run(bad),
        bad,
      ).toThrow(REFUSED);
      expect(
        () => db.prepare("UPDATE data_issues SET status = 'in_progress', status_at = ? WHERE id = 1").run(bad),
        bad,
      ).toThrow(REFUSED);
      // data_issues' first five instants are still checked after the remake.
      expect(
        () => db.prepare("UPDATE data_issues SET last_seen_at = ? WHERE id = 1").run(bad),
        bad,
      ).toThrow(REFUSED);
    }
    db.prepare(
      "UPDATE invoices SET status = 'cancelled', cancelled_reason = 'Raised in error', cancelled_at = ? WHERE id = 1",
    ).run(GOOD);
    db.prepare("UPDATE data_issues SET status = 'in_progress', status_at = ? WHERE id = 1").run(GOOD);
    expect(db.prepare("SELECT cancelled_at FROM invoices").pluck().get()).toBe(GOOD);
    expect(db.prepare("SELECT status_at FROM data_issues").pluck().get()).toBe(GOOD);
  });

  it("leaves instants already written alone, and checks only the ones an update changes", () => {
    const db = openMemoryDatabase();
    migrate(db, upTo("0702_issue_notes"));
    const client = practice(db);
    db.prepare(
      "INSERT INTO tasks (id, client_id, title, status, done_at, created_at) VALUES (1, ?, 'From the workbook', 'done', '2026-10-20', '2026-10-20 15:36:18')",
    ).run(client);
    db.prepare(
      "INSERT INTO aml_checks (client_id, checked_on, risk_level, outcome, review_due_on, updated_at) VALUES (?, '2026-10-20', 'low', 'verified', '2027-10-20', 'last week')",
    ).run(client);
    db.prepare(
      "INSERT INTO data_issues (id, dedupe_key, source, kind, title, status_at) VALUES (1, 'made-up-1', 'import', 'missing_value', 'Made-up issue', '2026-10-20')",
    ).run();
    const log = createMemoryLogger();
    migrate(db, MIGRATIONS, log);
    expect(
      log.lines.filter((l) => l.includes("Migration 0703_instant_shape:")),
    ).toEqual([
      expect.stringMatching(
        / WARN Migration 0703_instant_shape: 3 existing row\(s\) .* left as they are/,
      ),
    ]);
    expect(
      db.prepare("SELECT done_at, created_at FROM tasks WHERE id = 1").get(),
    ).toEqual({ done_at: "2026-10-20", created_at: "2026-10-20 15:36:18" });
    expect(db.prepare("SELECT updated_at FROM aml_checks").pluck().get()).toBe("last week");
    expect(db.prepare("SELECT status_at FROM data_issues").pluck().get()).toBe("2026-10-20");

    // A change to other columns, or to another instant, leaves the old values alone.
    db.prepare("UPDATE tasks SET notes = 'Checked', updated_at = ? WHERE id = 1").run(GOOD);
    db.prepare("UPDATE data_issues SET note = 'Checked', updated_at = ? WHERE id = 1").run(GOOD);
    expect(
      db.prepare("SELECT notes, done_at FROM tasks WHERE id = 1").get(),
    ).toEqual({ notes: "Checked", done_at: "2026-10-20" });
    // Changing one to another bad shape is refused; to a good one, taken.
    expect(() =>
      db.prepare("UPDATE data_issues SET status_at = '2026-10-21' WHERE id = 1").run(),
    ).toThrow(REFUSED);
    db.prepare("UPDATE data_issues SET status_at = ? WHERE id = 1").run(GOOD);
    expect(db.prepare("SELECT status_at FROM data_issues").pluck().get()).toBe(GOOD);

    const fresh = createMemoryLogger();
    migrate(openMemoryDatabase(), MIGRATIONS, fresh);
    expect(
      fresh.lines.filter((l) => l.includes("Migration 0703_instant_shape:")),
    ).toEqual([
      expect.stringMatching(/ INFO Migration 0703_instant_shape: 0 existing row\(s\)/),
    ]);
  });
});

/**
 * OD-9, GAP-SC-06: 0902_instant_shape gives every table of comms and
 * references (0800–0999) the triggers instantTriggers() writes; the rows
 * already there are left alone.
 */
describe("the shape of new instants in comms and references", () => {
  const REFUSED = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/;
  const GOOD = "2026-10-20T15:36:18.992Z";
  const BAD = [
    "2026-10-20",
    "2026-10-20T15:36:18.992",
    "2026-10-20T15:36:18Z",
    "2026-13-01T00:00:00.000Z",
    "yesterday",
  ];
  const upTo = (id: string): typeof MIGRATIONS =>
    MIGRATIONS.filter((m) => compareMigrationIds(m.id, id) <= 0);
  type Db = ReturnType<typeof openMemoryDatabase>;
  const instantColumns = (db: Db, table: string): string[] =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
      .map((c) => c.name)
      .filter((n) => n.endsWith("_at"));
  const tableNames = (db: Db): string[] =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all() as string[];
  const pair = (db: Db, table: string): Array<{ name: string; sql: string }> =>
    db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND name GLOB '*_instant_*' ORDER BY name",
      )
      .all(table) as Array<{ name: string; sql: string }>;
  /** A made-up client, with the user who records things for it. */
  const practice = (db: Db): number => {
    db.prepare(
      "INSERT INTO users (id, username, name, role) VALUES (1, 'jobloggs', 'Jo Bloggs', 'partner')",
    ).run();
    return Number(
      db
        .prepare(
          "INSERT INTO clients (code, name, type, status) VALUES ('TC0001', 'Made-up TC0001 Ltd', 'company', 'active')",
        )
        .run().lastInsertRowid,
    );
  };
  const vaultKey = (db: Db, at: string) =>
    db
      .prepare(
        "INSERT INTO vault_keys (version, kdf, salt, n, r, p, verifier, created_at) VALUES (1, 'scrypt', 'c2FsdA', 16384, 8, 1, 'made-up', ?)",
      )
      .run(at);

  it("names every *_at column of every table the range makes and gives each both triggers", () => {
    const before = openMemoryDatabase();
    migrate(before, upTo("0799_end"));
    const older = new Set(tableNames(before));
    const db = openMemoryDatabase();
    migrate(db, upTo("0999_end"));
    const made = tableNames(db).filter(
      (t) => !older.has(t) && instantColumns(db, t).length > 0,
    );
    expect(Object.keys(RANGE_0800_0999_INSTANTS).sort()).toEqual(made);
    // The range adds no instant to a lower range's table.
    const grown = [...older].filter(
      (t) => instantColumns(db, t).join() !== instantColumns(before, t).join(),
    );
    expect(grown).toEqual([]);
    for (const table of made) {
      const columns = instantColumns(db, table);
      expect(RANGE_0800_0999_INSTANTS[table], table).toEqual(columns);
      const own = pair(db, table);
      expect(own.map((t) => t.name)).toEqual([
        `${table}_instant_insert`,
        `${table}_instant_update`,
      ]);
      expect(own[1].sql).toContain(`BEFORE UPDATE OF ${columns.join(", ")} ON ${table}`);
    }
    // Later migrations keep them: no later range rebuilds these tables.
    const full = openMemoryDatabase();
    migrate(full, MIGRATIONS);
    for (const table of made)
      expect(pair(full, table).map((t) => t.sql), table).toEqual(
        pair(db, table).map((t) => t.sql),
      );
  });

  it("refuses a badly shaped instant on insert, in comms and references, and takes a good one or NULL", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const client = practice(db);
    const comm = (at: string) =>
      db
        .prepare(
          "INSERT INTO communications (client_id, channel, body, happened_at) VALUES (?, 'call', 'Asked for the bank statements', ?)",
        )
        .run(client, at);
    const doc = (at: string, n: number) =>
      db
        .prepare(
          "INSERT INTO documents (client_id, file_name, rel_path, size_bytes, created_at) VALUES (?, 'Accounts.pdf', ?, 100, ?)",
        )
        .run(client, `TC0001/Accounts ${n}.pdf`, at);
    const reference = (at: string) =>
      db
        .prepare(
          "INSERT INTO client_identifiers (client_id, kind, value, updated_at) VALUES (?, 'eori', 'GB123456789000', ?)",
        )
        .run(client, at);
    const consent = (at: string) =>
      db
        .prepare(
          "INSERT INTO credential_consents (client_id, given_on, method, recorded_by, recorded_at, created_at) VALUES (?, '2026-10-20', 'email', 1, ?, ?)",
        )
        .run(client, at, GOOD);
    for (const bad of BAD) {
      expect(() => comm(bad), bad).toThrow(REFUSED);
      expect(() => doc(bad, 1), bad).toThrow(REFUSED);
      expect(() => reference(bad), bad).toThrow(REFUSED);
      expect(() => consent(bad), bad).toThrow(REFUSED);
      expect(() => vaultKey(db, bad), bad).toThrow(REFUSED);
    }
    comm(GOOD);
    doc(GOOD, 1);
    reference(GOOD);
    consent(GOOD);
    vaultKey(db, GOOD);
    // A login never revealed has no last_revealed_at: NULL is taken, and the NOW default is itself the stored shape.
    const login = Number(
      db
        .prepare(
          "INSERT INTO credential_vault (owner, client_id, platform) VALUES ('client', ?, 'Made-up portal')",
        )
        .run(client).lastInsertRowid,
    );
    db.prepare(
      "INSERT INTO credential_secrets (credential_id, field, secret_enc, key_version) VALUES (?, 'password', 'vault1:bWFkZS11cA', 1)",
    ).run(login);
    expect(
      db.prepare("SELECT last_revealed_at FROM credential_secrets").pluck().get(),
    ).toBeNull();
    expect(db.prepare("SELECT happened_at FROM communications").pluck().get()).toBe(GOOD);
  });

  it("refuses changing an instant to a badly shaped one", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const client = practice(db);
    db.prepare(
      "INSERT INTO communications (id, client_id, channel, body, happened_at, follow_up_on) VALUES (1, ?, 'call', 'Asked for the bank statements', ?, '2026-10-27')",
    ).run(client, GOOD);
    vaultKey(db, GOOD);
    db.prepare(
      "INSERT INTO credential_vault (id, owner, client_id, platform) VALUES (1, 'client', ?, 'Made-up portal')",
    ).run(client);
    db.prepare(
      "INSERT INTO credential_secrets (id, credential_id, field, secret_enc, key_version) VALUES (1, 1, 'password', 'vault1:bWFkZS11cA', 1)",
    ).run();
    for (const bad of BAD) {
      expect(
        () => db.prepare("UPDATE communications SET follow_up_done_at = ? WHERE id = 1").run(bad),
        bad,
      ).toThrow(REFUSED);
      expect(
        () =>
          db
            .prepare(
              "UPDATE credential_secrets SET reveal_count = reveal_count + 1, last_revealed_at = ? WHERE id = 1",
            )
            .run(bad),
        bad,
      ).toThrow(REFUSED);
    }
    db.prepare("UPDATE communications SET follow_up_done_at = ? WHERE id = 1").run(GOOD);
    db.prepare(
      "UPDATE credential_secrets SET reveal_count = reveal_count + 1, last_revealed_at = ? WHERE id = 1",
    ).run(GOOD);
    expect(
      db.prepare("SELECT follow_up_done_at FROM communications").pluck().get(),
    ).toBe(GOOD);
    expect(
      db.prepare("SELECT last_revealed_at FROM credential_secrets").pluck().get(),
    ).toBe(GOOD);
  });

  it("leaves instants already written alone, and checks only the ones an update changes", () => {
    const db = openMemoryDatabase();
    migrate(db, upTo("0901_references"));
    const client = practice(db);
    db.prepare(
      "INSERT INTO communications (id, client_id, channel, body, happened_at) VALUES (1, ?, 'call', 'From the workbook', '2026-10-20')",
    ).run(client);
    db.prepare(
      "INSERT INTO client_identifiers (id, client_id, kind, value, created_at) VALUES (1, ?, 'eori', 'GB123456789000', '2026-10-20 15:36:18')",
    ).run(client);
    const log = createMemoryLogger();
    migrate(db, MIGRATIONS, log);
    expect(
      log.lines.filter((l) => l.includes("Migration 0902_instant_shape:")),
    ).toEqual([
      expect.stringMatching(
        / WARN Migration 0902_instant_shape: 2 existing row\(s\) .* left as they are/,
      ),
    ]);
    expect(db.prepare("SELECT happened_at FROM communications").pluck().get()).toBe(
      "2026-10-20",
    );
    expect(db.prepare("SELECT created_at FROM client_identifiers").pluck().get()).toBe(
      "2026-10-20 15:36:18",
    );

    // A change to other columns, or to another instant, leaves the old values alone.
    db.prepare("UPDATE communications SET subject = 'Checked', updated_at = ? WHERE id = 1").run(GOOD);
    db.prepare("UPDATE client_identifiers SET notes = 'Checked' WHERE id = 1").run();
    expect(
      db.prepare("SELECT subject, happened_at FROM communications WHERE id = 1").get(),
    ).toEqual({ subject: "Checked", happened_at: "2026-10-20" });
    // Changing one to another bad shape is refused; to a good one, taken.
    expect(() =>
      db.prepare("UPDATE communications SET happened_at = '2026-10-21' WHERE id = 1").run(),
    ).toThrow(REFUSED);
    db.prepare("UPDATE communications SET happened_at = ? WHERE id = 1").run(GOOD);
    expect(db.prepare("SELECT happened_at FROM communications").pluck().get()).toBe(GOOD);

    const fresh = createMemoryLogger();
    migrate(openMemoryDatabase(), MIGRATIONS, fresh);
    expect(
      fresh.lines.filter((l) => l.includes("Migration 0902_instant_shape:")),
    ).toEqual([
      expect.stringMatching(/ INFO Migration 0902_instant_shape: 0 existing row\(s\)/),
    ]);
  });
});

/**
 * OD-9, GAP-SC-06: 1103_instant_shape gives every table of import, insights
 * and analytics (1000–1199) the triggers instantTriggers() writes; the rows
 * already there are left alone.
 */
describe("the shape of new instants in import and insights", () => {
  const REFUSED = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/;
  const GOOD = "2026-10-20T15:36:18.992Z";
  const BAD = [
    "2026-10-20",
    "2026-10-20T15:36:18.992",
    "2026-10-20T15:36:18Z",
    "2026-13-01T00:00:00.000Z",
    "yesterday",
  ];
  const SHA = "a".repeat(64);
  const upTo = (id: string): typeof MIGRATIONS =>
    MIGRATIONS.filter((m) => compareMigrationIds(m.id, id) <= 0);
  type Db = ReturnType<typeof openMemoryDatabase>;
  const instantColumns = (db: Db, table: string): string[] =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
      .map((c) => c.name)
      .filter((n) => n.endsWith("_at"));
  const tableNames = (db: Db): string[] =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all() as string[];
  const pair = (db: Db, table: string): Array<{ name: string; sql: string }> =>
    db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND name GLOB '*_instant_*' ORDER BY name",
      )
      .all(table) as Array<{ name: string; sql: string }>;
  /** A made-up import of a made-up workbook. */
  const batch = (db: Db, uid: string, committedAt: string) =>
    db
      .prepare(
        "INSERT INTO import_batches (batch_uid, adapter_id, adapter_version, source_system, file_name, file_sha256, file_size, plan_date, plan_fingerprint, status, committed_at) VALUES (?, 'workbook', '1', 'workbook', 'Made-up workbook.xlsx', ?, 100, '2026-10-20', ?, 'committed', ?)",
      )
      .run(uid, SHA, SHA, committedAt);
  const link = (db: Db, key: string, at: string) =>
    db
      .prepare(
        "INSERT INTO import_links (source_system, entity_table, external_key, entity_id, updated_at) VALUES ('workbook', 'clients', ?, 1, ?)",
      )
      .run(key, at);
  const change = (db: Db, batchId: number, at: string) =>
    db
      .prepare(
        "INSERT INTO import_changes (batch_id, entity_table, entity_id, external_key, action, created_at) VALUES (?, 'clients', 1, 'TC0001', 'insert', ?)",
      )
      .run(batchId, at);
  const seen = (db: Db, key: string, at: string) =>
    db
      .prepare(
        "INSERT INTO notification_seen (recipient, seen_key, seen_at) VALUES ('user:1', ?, ?)",
      )
      .run(key, at);

  it("names every *_at column of every table the range makes and gives each both triggers", () => {
    const before = openMemoryDatabase();
    migrate(before, upTo("0999_end"));
    const older = new Set(tableNames(before));
    const db = openMemoryDatabase();
    migrate(db, upTo("1199_end"));
    // 1103 covers the tables of its fixed list; import_held_rows (1003) makes its own pair.
    const own = new Set(["import_held_rows"]);
    const withInstants = tableNames(db).filter(
      (t) => !older.has(t) && instantColumns(db, t).length > 0,
    );
    const made = withInstants.filter((t) => !own.has(t));
    expect(withInstants.filter((t) => own.has(t))).toEqual([...own]);
    expect(Object.keys(RANGE_1000_1199_INSTANTS).sort()).toEqual(made);
    expect(instantColumns(db, "import_held_rows")).toEqual([...IMPORT_HELD_ROWS_INSTANTS]);
    // The range adds no instant to a lower range's table.
    const grown = [...older].filter(
      (t) => instantColumns(db, t).join() !== instantColumns(before, t).join(),
    );
    expect(grown).toEqual([]);
    for (const table of withInstants) {
      const columns = instantColumns(db, table);
      if (!own.has(table)) expect(RANGE_1000_1199_INSTANTS[table], table).toEqual(columns);
      const triggers = pair(db, table);
      expect(triggers.map((t) => t.name)).toEqual([
        `${table}_instant_insert`,
        `${table}_instant_update`,
      ]);
      expect(triggers[1].sql).toContain(`BEFORE UPDATE OF ${columns.join(", ")} ON ${table}`);
    }
    // Later migrations keep them: no later range rebuilds these tables.
    const full = openMemoryDatabase();
    migrate(full, MIGRATIONS);
    for (const table of withInstants)
      expect(pair(full, table).map((t) => t.sql), table).toEqual(
        pair(db, table).map((t) => t.sql),
      );
  });

  it("refuses a badly shaped instant on insert, in import and insights, and takes a good one or NULL", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    for (const bad of BAD) {
      expect(() => batch(db, `bad-${bad}`, bad), bad).toThrow(REFUSED);
      expect(() => link(db, "TC0001", bad), bad).toThrow(REFUSED);
      expect(() => seen(db, "deadline:42:2026-11-30:soon", bad), bad).toThrow(REFUSED);
    }
    const id = Number(batch(db, "batch-1", GOOD).lastInsertRowid);
    for (const bad of BAD) expect(() => change(db, id, bad), bad).toThrow(REFUSED);
    change(db, id, GOOD);
    link(db, "TC0001", GOOD);
    seen(db, "deadline:42:2026-11-30:soon", GOOD);
    // A batch not undone has no undone_at: NULL is taken, and the NOW default is itself the stored shape.
    expect(
      db.prepare("SELECT undone_at, created_at FROM import_batches WHERE id = ?").get(id),
    ).toEqual({ undone_at: null, created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) });
    expect(db.prepare("SELECT seen_at FROM notification_seen").pluck().get()).toBe(GOOD);
  });

  it("refuses changing an instant to a badly shaped one", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    const id = Number(batch(db, "batch-1", GOOD).lastInsertRowid);
    link(db, "TC0001", GOOD);
    for (const bad of BAD) {
      expect(
        () =>
          db
            .prepare("UPDATE import_batches SET status = 'undone', undone_at = ? WHERE id = ?")
            .run(bad, id),
        bad,
      ).toThrow(REFUSED);
      expect(
        () => db.prepare("UPDATE import_links SET updated_at = ?").run(bad),
        bad,
      ).toThrow(REFUSED);
    }
    db.prepare("UPDATE import_batches SET status = 'undone', undone_at = ? WHERE id = ?").run(
      GOOD,
      id,
    );
    db.prepare("UPDATE import_links SET updated_at = ?").run(GOOD);
    expect(db.prepare("SELECT undone_at FROM import_batches").pluck().get()).toBe(GOOD);
    expect(db.prepare("SELECT updated_at FROM import_links").pluck().get()).toBe(GOOD);
  });

  it("leaves instants already written alone, and checks only the ones an update changes", () => {
    const db = openMemoryDatabase();
    migrate(db, upTo("1102_notification_client"));
    batch(db, "batch-1", "2026-10-20");
    seen(db, "deadline:42:2026-11-30:soon", "2026-10-20 15:36:18");
    const log = createMemoryLogger();
    migrate(db, MIGRATIONS, log);
    expect(
      log.lines.filter((l) => l.includes("Migration 1103_instant_shape:")),
    ).toEqual([
      expect.stringMatching(
        / WARN Migration 1103_instant_shape: 2 existing row\(s\) .* left as they are/,
      ),
    ]);
    expect(db.prepare("SELECT committed_at FROM import_batches").pluck().get()).toBe(
      "2026-10-20",
    );
    expect(db.prepare("SELECT seen_at FROM notification_seen").pluck().get()).toBe(
      "2026-10-20 15:36:18",
    );

    // A change to other columns, or to another instant, leaves the old value alone.
    db.prepare("UPDATE import_batches SET stats_json = '{\"clients\":1}' WHERE id = 1").run();
    db.prepare("UPDATE import_batches SET status = 'undone', undone_at = ? WHERE id = 1").run(GOOD);
    expect(
      db.prepare("SELECT status, committed_at FROM import_batches WHERE id = 1").get(),
    ).toEqual({ status: "undone", committed_at: "2026-10-20" });
    // Changing one to another bad shape is refused; to a good one, taken.
    expect(() =>
      db.prepare("UPDATE notification_seen SET seen_at = '2026-10-21'").run(),
    ).toThrow(REFUSED);
    db.prepare("UPDATE notification_seen SET seen_at = ?").run(GOOD);
    expect(db.prepare("SELECT seen_at FROM notification_seen").pluck().get()).toBe(GOOD);

    const fresh = createMemoryLogger();
    migrate(openMemoryDatabase(), MIGRATIONS, fresh);
    expect(
      fresh.lines.filter((l) => l.includes("Migration 1103_instant_shape:")),
    ).toEqual([
      expect.stringMatching(/ INFO Migration 1103_instant_shape: 0 existing row\(s\)/),
    ]);
  });
});

/**
 * OD-9, GAP-SC-06: 1233_instant_shape gives every table of integrations
 * (1200–1299) the triggers instantTriggers() writes, for every instant the app
 * writes itself; the three Companies House and HMRC give are stored as given.
 * The rows already there are left alone.
 */
describe("the shape of new instants in integrations", () => {
  const REFUSED = /must be a real instant, written YYYY-MM-DDTHH:MM:SS.mmmZ/;
  const GOOD = "2026-10-20T15:36:18.992Z";
  const BAD = [
    "2026-10-20",
    "2026-10-20T15:36:18.992",
    "2026-10-20T15:36:18Z",
    "2026-13-01T00:00:00.000Z",
    "yesterday",
  ];
  const upTo = (id: string): typeof MIGRATIONS =>
    MIGRATIONS.filter((m) => compareMigrationIds(m.id, id) <= 0);
  type Db = ReturnType<typeof openMemoryDatabase>;
  const instantColumns = (db: Db, table: string): string[] =>
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>)
      .map((c) => c.name)
      .filter((n) => n.endsWith("_at"));
  const tableNames = (db: Db): string[] =>
    db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .pluck()
      .all() as string[];
  const pair = (db: Db, table: string): Array<{ name: string; sql: string }> =>
    db
      .prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND name GLOB '*_instant_*' ORDER BY name",
      )
      .all(table) as Array<{ name: string; sql: string }>;
  /** A made-up company's last check. */
  const state = (db: Db, number: string, checkedAt: string) =>
    db
      .prepare("INSERT INTO ch_company_state (company_number, company_name, checked_at) VALUES (?, 'Made-up Ltd', ?)")
      .run(number, checkedAt);
  const change = (db: Db, key: string, foundAt: string, publishedAt: string | null = null) =>
    db
      .prepare(
        "INSERT INTO ch_changes (company_number, source, category, summary, change_key, published_at, found_at) VALUES ('00000001', 'stream', 'other', 'Made-up change', ?, ?, ?)",
      )
      .run(key, publishedAt, foundAt);
  const run = (db: Db, startedAt: string) =>
    db
      .prepare(
        "INSERT INTO hmrc_sync_runs (environment, trigger_kind, pc_name, started_at, heartbeat_at, rules_version, parser_version, app_version) VALUES ('sandbox', 'daily', 'MADE-UP-PC', ?, ?, '1', '1', '0.0.0')",
      )
      .run(startedAt, startedAt);

  it("names every *_at column of every table the range makes and gives each both triggers", () => {
    const before = openMemoryDatabase();
    migrate(before, upTo("1199_end"));
    const older = new Set(tableNames(before));
    const db = openMemoryDatabase();
    migrate(db, upTo("1299_end")); // this range alone: a higher domain's tables are its own tests'
    const made = tableNames(db).filter(
      (t) => !older.has(t) && instantColumns(db, t).length > 0,
    );
    expect(Object.keys(RANGE_1200_1299_INSTANTS).sort()).toEqual(made);
    // The range adds no instant to a lower range's table.
    const grown = [...older].filter(
      (t) => instantColumns(db, t).join() !== instantColumns(before, t).join(),
    );
    expect(grown).toEqual([]);
    for (const table of made) {
      const given = RANGE_1200_1299_GIVEN_INSTANTS[table] ?? [];
      const columns = instantColumns(db, table).filter((c) => !given.includes(c));
      expect(RANGE_1200_1299_INSTANTS[table], table).toEqual(columns);
      for (const c of given) expect(instantColumns(db, table), table).toContain(c);
      const own = pair(db, table);
      expect(own.map((t) => t.name)).toEqual([
        `${table}_instant_insert`,
        `${table}_instant_update`,
      ]);
      expect(own[1].sql).toContain(`BEFORE UPDATE OF ${columns.join(", ")} ON ${table}`);
      for (const c of given)
        for (const t of own) expect(t.sql, `${table}.${c}`).not.toContain(`NEW.${c}`);
    }
    expect(Object.keys(RANGE_1200_1299_GIVEN_INSTANTS).sort()).toEqual([
      "ch_changes",
      "itsa_calculations",
      "vat_returns",
    ]);
  });

  it("refuses a badly shaped instant on insert, in integrations, and takes a good one or NULL", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    for (const bad of BAD) {
      expect(() => state(db, "00000001", bad), bad).toThrow(REFUSED);
      expect(() => change(db, `bad-${bad}`, bad), bad).toThrow(REFUSED);
      expect(() => run(db, bad), bad).toThrow(REFUSED);
    }
    state(db, "00000001", GOOD);
    change(db, "good", GOOD);
    const id = Number(run(db, GOOD).lastInsertRowid);
    // A run still going has no finished_at: NULL is taken, and the NOW default is itself the stored shape.
    expect(
      db.prepare("SELECT finished_at FROM hmrc_sync_runs WHERE id = ?").pluck().get(id),
    ).toBeNull();
    expect(db.prepare("SELECT created_at FROM ch_company_state").pluck().get()).toMatch(
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/,
    );
  });

  it("takes the instants Companies House and HMRC give as they are", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    change(db, "stream-1", GOOD, "2017-03-02T16:05:33");
    expect(db.prepare("SELECT published_at FROM ch_changes").pluck().get()).toBe(
      "2017-03-02T16:05:33",
    );
    db.prepare("UPDATE ch_changes SET published_at = '2017-03-02T16:05:34Z'").run();
    expect(db.prepare("SELECT published_at FROM ch_changes").pluck().get()).toBe(
      "2017-03-02T16:05:34Z",
    );
  });

  it("refuses changing an instant to a badly shaped one", () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    state(db, "00000001", GOOD);
    const id = Number(run(db, GOOD).lastInsertRowid);
    for (const bad of BAD) {
      expect(
        () => db.prepare("UPDATE ch_company_state SET checked_at = ?").run(bad),
        bad,
      ).toThrow(REFUSED);
      expect(
        () =>
          db
            .prepare("UPDATE hmrc_sync_runs SET outcome = 'completed', finished_at = ? WHERE id = ?")
            .run(bad, id),
        bad,
      ).toThrow(REFUSED);
    }
    const later = "2026-10-20T15:40:00.000Z";
    db.prepare("UPDATE ch_company_state SET checked_at = ?").run(later);
    db.prepare("UPDATE hmrc_sync_runs SET outcome = 'completed', finished_at = ? WHERE id = ?").run(
      later,
      id,
    );
    expect(db.prepare("SELECT checked_at FROM ch_company_state").pluck().get()).toBe(later);
    expect(db.prepare("SELECT finished_at FROM hmrc_sync_runs").pluck().get()).toBe(later);
  });

  it("leaves instants already written alone, and checks only the ones an update changes", () => {
    const db = openMemoryDatabase();
    migrate(db, upTo("1232_itsa_biss"));
    state(db, "00000001", "2026-10-20");
    change(db, "old", "2026-10-20 15:36:18");
    const log = createMemoryLogger();
    migrate(db, MIGRATIONS, log);
    expect(
      log.lines.filter((l) => l.includes("Migration 1233_instant_shape:")),
    ).toEqual([
      expect.stringMatching(
        / WARN Migration 1233_instant_shape: 2 existing row\(s\) .* left as they are/,
      ),
    ]);
    expect(db.prepare("SELECT checked_at FROM ch_company_state").pluck().get()).toBe(
      "2026-10-20",
    );
    expect(db.prepare("SELECT found_at FROM ch_changes").pluck().get()).toBe(
      "2026-10-20 15:36:18",
    );

    // A change to other columns, or to another instant, leaves the old value alone.
    db.prepare("UPDATE ch_company_state SET problem = 'Made-up problem'").run();
    db.prepare("UPDATE ch_company_state SET updated_at = ?").run(GOOD);
    expect(
      db.prepare("SELECT problem, checked_at FROM ch_company_state").get(),
    ).toEqual({ problem: "Made-up problem", checked_at: "2026-10-20" });
    // Changing one to another bad shape is refused; to a good one, taken.
    expect(() =>
      db.prepare("UPDATE ch_changes SET found_at = '2026-10-21'").run(),
    ).toThrow(REFUSED);
    db.prepare("UPDATE ch_changes SET found_at = ?").run(GOOD);
    expect(db.prepare("SELECT found_at FROM ch_changes").pluck().get()).toBe(GOOD);

    const fresh = createMemoryLogger();
    migrate(openMemoryDatabase(), MIGRATIONS, fresh);
    expect(
      fresh.lines.filter((l) => l.includes("Migration 1233_instant_shape:")),
    ).toEqual([
      expect.stringMatching(/ INFO Migration 1233_instant_shape: 0 existing row\(s\)/),
    ]);
  });
});

/**
 * OD-46 part 5, C15.25 (07 §36.7): 0505_accounting_periods makes the table of
 * recorded periods. Its CHECKs hold what one row can hold; the rest is
 * checkAccountingPeriod()'s (P7.46).
 */
describe("accounting periods", () => {
  const setUp = () => {
    const db = openMemoryDatabase();
    migrate(db, MIGRATIONS);
    db.prepare(
      "INSERT INTO users (id, username, name, role) VALUES (1, 'jobloggs', 'Jo Bloggs', 'partner')",
    ).run();
    const client = Number(
      db
        .prepare("INSERT INTO clients (code, name, type, status) VALUES ('TC0001', 'Made-up TC0001 Ltd', 'company', 'active')")
        .run().lastInsertRowid,
    );
    const add = (row: Record<string, unknown>) => {
      const full: Record<string, unknown> = {
        client_id: client,
        scope: "accounts",
        starts_on: "2026-04-01",
        ends_on: "2027-06-30",
        change: "extended",
        notice_on: "2026-12-01",
        reason: "Extended to line up with the parent",
        created_by: 1,
        ...row,
      };
      const cols = Object.keys(full);
      return db
        .prepare(`INSERT INTO accounting_periods (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`)
        .run(...cols.map((c) => full[c]));
    };
    return { db, client, add };
  };

  it("keeps a period with its change, reason and who, and goes with the client", () => {
    const { db, client, add } = setUp();
    add({});
    add({ scope: "ct", starts_on: "2026-04-01", ends_on: "2027-03-31", change: "one_off", notice_on: null });
    const row = db.prepare("SELECT * FROM accounting_periods WHERE scope = 'accounts'").get() as Record<string, unknown>;
    expect(row).toMatchObject({ origin: "person", change: "extended", limit_exception: null, created_by: 1 });
    expect(String(row.created_at)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    db.prepare("DELETE FROM clients WHERE id = ?").run(client);
    expect(db.prepare("SELECT count(*) FROM accounting_periods").pluck().get()).toBe(0);
  });

  it("refuses what one row can't hold", () => {
    const { add } = setUp();
    const refused = [
      { scope: "vat" },
      { change: "moved" },
      { origin: "import" },
      { ends_on: "2026-04-01" },
      { ends_on: "2026-03-31" },
      { starts_on: "2026-02-30" },
      { reason: "  " },
      { reason: null },
      // s390(3): a reference date more than 7 days from the end.
      { reference_date: "2027-07-08" },
      // A person's shortened or extended change needs its AA01 date.
      { notice_on: null },
      { change: "shortened", ends_on: "2026-12-31", notice_on: null },
      // An exception has its reason; a reason comes only with an exception.
      { limit_exception: "administration" },
      { limit_exception: "administration", limit_exception_reason: " " },
      { limit_exception_reason: "In administration" },
      { limit_exception: "over_24_months", limit_exception_reason: "No such exception" },
      { created_at: "2026-10-20" },
    ];
    for (const row of refused) expect(() => add(row), JSON.stringify(row)).toThrow();
  });

  it("takes the 7-day rule, the exempt origins and an exception with its reason", () => {
    const { db, add } = setUp();
    add({ reference_date: "2027-07-07" });
    add({ starts_on: "2027-07-01", ends_on: "2028-06-30", change: "shortened", origin: "companies_house", notice_on: null });
    add({ starts_on: "2028-07-01", ends_on: "2028-12-31", change: "final", origin: "stop", notice_on: null });
    add({ scope: "ct", limit_exception: "administration", limit_exception_reason: "The company is in administration" });
    expect(db.prepare("SELECT count(*) FROM accounting_periods").pluck().get()).toBe(4);
    // One period of a client and scope per start date.
    expect(() => add({ ends_on: "2027-03-31", change: "one_off", notice_on: null })).toThrow(/UNIQUE/);
  });
});
