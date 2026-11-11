/**
 * A second run changes nothing, the invariant holds, and nothing leaks
 * (07 §29.6, §29.5, §29.9 "No leaks"; C10.15b, P8.65b).
 *
 * Each of HMRC's published obligations scenarios (tests/fixtures/hmrc, P8.65)
 * is served through the real HTTP client over a fake transport, so nothing
 * reaches HMRC, and synced by the real sync service beside a book of 15
 * clients HMRC holds nothing for; half the scenarios give the record the
 * opposite cadence, as the matrix does. Then:
 *
 *   idempotency  a second sync on identical responses, then *Recheck all
 *                clients*: every client *unchanged* (the same content
 *                hashes, no new snapshot), 0 deadline writes, 0 new
 *                regenerate audit rows, Recheck all zeros, and the same
 *                checksum, the SHA-256 of
 *                `id|kind|period_end|period_start|source|due_date|status|historic|basis|rule|done_on|not_needed_reason|assignee_id`
 *                in id order
 *   invariant    vatInvariant() (P8.64) finds 0 violations
 *   no leaks     every row HMRC code wrote (audit entries by HMRC_ACTOR or
 *                with an `hmrc*` action, the API log, `hmrc.*`
 *                notifications, data issues keyed `hmrc…`) and the app log
 *                hold no VRN or NINO; the whole database and every log hold
 *                no token or secret; and the database export (every
 *                register the data explorer gives a partner) and every log
 *                hold none of the fixtures' period keys
 *
 * Every VAT number, NINO, ARN, token and secret is made up.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMemoryLogger,
  setAppLogger,
  createConsoleLogger,
} from "@main/app/logger";
import { setSetting } from "@main/db/settings";
import { catalogue, readRegister } from "@main/import/explorer";
import {
  confirmHmrcIdentity,
  FACT_KEYS,
  HMRC_ACTOR,
  registerHmrcDeadlineFacts,
  vatFingerprint,
} from "@main/integrations/hmrc";
import { saveConnection } from "@main/integrations/hmrc/connections";
import type {
  HeaderSet,
  HeaderSetInput,
} from "@main/integrations/hmrc/fph/headers";
import { HmrcClient } from "@main/integrations/hmrc/http/client";
import { notifySyncRun } from "@main/integrations/hmrc/notices";
import type { HmrcRequest } from "@main/integrations/hmrc/oauth/authorize";
import { saveSettings } from "@main/integrations/hmrc/settings";
import { vatInvariant } from "@main/integrations/hmrc/sync/report";
import {
  hmrcSyncFetch,
  runLook,
  type LookInput,
  type LookResult,
} from "@main/integrations/hmrc/sync/service";
import { clearDeadlineFactSources } from "@main/records/compliance";
import {
  partner,
  practice,
  staff,
  type Practice,
} from "../../compliance/helpers";
import { feedBasis as savedFeedBasis } from "@main/integrations/hmrc/sync/facts";
import { currentEnvironment as savedFeedEnvironment } from "@main/integrations/hmrc/settings";

// ── The fixtures (P8.65's) ──────────────────────────────────────────────────

interface Obligation {
  start: string;
  end: string;
  status: "O" | "F";
  periodKey: string;
}
interface Fixture {
  scenario?: string | null;
  cadence?: "quarterly" | "monthly" | "irregular";
  clock?: string;
  status: number;
  body: unknown;
}
const fixturesIn = (file: string): Record<string, Fixture> =>
  (
    JSON.parse(readFileSync(`tests/fixtures/hmrc/${file}`, "utf8")) as {
      fixtures: Record<string, Fixture>;
    }
  ).fixtures;
const OBLIGATIONS = fixturesIn("vat-obligations.json");
const OTHER = fixturesIn("vat-other.json");
const listOf = (f: Fixture): Obligation[] =>
  (f.body as { obligations?: Obligation[] } | null)?.obligations ?? [];
const SCENARIOS = Object.keys(OBLIGATIONS).filter(
  (k) => !k.startsWith("SYNTHETIC_"),
);
/** Every period key the fixtures hold: the sandbox's known keys. */
const PERIOD_KEYS = [
  ...new Set(
    Object.values({ ...OBLIGATIONS, ...OTHER }).flatMap((f) =>
      listOf(f).map((o) => o.periodKey),
    ),
  ),
];

// ── The made-up secrets ─────────────────────────────────────────────────────

const SECRET = "sandbox-secret-Zq7Wm3Kp9Rt2Vx5Ny8";
const REFRESH_TOKEN = "refresh-token-Lb4Hc6Jd8Fg1Ks3";
const APP_TOKEN = "application-token-Pw2Qe5Tr7Yu9Io1";
const accessToken = (connectionId: number): string =>
  `access-token-${connectionId}-Mn3Bv6Cx9Za2`;
const NINOS = ["JG103759A", "JG103759B", "JG103759C"];

// ── The fake HMRC ───────────────────────────────────────────────────────────

type Endpoint =
  | "obligations"
  | "liabilities"
  | "payments"
  | "penalties"
  | "information";
type Answer = Pick<Fixture, "status" | "body">;
type Hmrc = (endpoint: Endpoint, q: Record<string, string>) => Answer;

const inRange = (d: string | undefined, q: Record<string, string>): boolean =>
  d !== undefined && (!q.from || (d >= q.from && d <= q.to));

/** HMRC as the fixture has it (the matrix's replay): obligations by status and overlap; the published liability and payment in range; the published 404 for the rest. */
const replay =
  (f: Fixture): Hmrc =>
  (endpoint, q) => {
    if (endpoint === "obligations") {
      if (f.status !== 200) return f;
      return {
        status: 200,
        body: {
          obligations: listOf(f).filter(
            (x) =>
              (!q.status || x.status === q.status) &&
              (!q.from || (x.end >= q.from && x.start <= q.to)),
          ),
        },
      };
    }
    if (endpoint === "liabilities") {
      const list = (
        OTHER.LIABILITIES.body as {
          liabilities: Array<{ taxPeriod: { to: string } }>;
        }
      ).liabilities.filter((l) => inRange(l.taxPeriod.to, q));
      return list.length
        ? { status: 200, body: { liabilities: list } }
        : OTHER.NOTHING_HELD;
    }
    if (endpoint === "payments") {
      const list = (
        OTHER.PAYMENTS.body as { payments: Array<{ received: string }> }
      ).payments.filter((x) => inRange(x.received, q));
      return list.length
        ? { status: 200, body: { payments: list } }
        : OTHER.NOTHING_HELD;
    }
    return OTHER.NOTHING_HELD;
  };
const nothing: Hmrc = () => OTHER.NOTHING_HELD;

const VRN = (n: number): string => String(100000000 + n);
const BOOK_SIZE = 15;

let p: Practice;
let clock: number;
let connectionId: number;
let answers: Map<string, Hmrc>;
let vrns: string[];
let logged: ReturnType<typeof createMemoryLogger>;
let printed: string[];

const now = (): Date => new Date(clock);
const sleep = async (ms: number): Promise<void> => {
  clock += ms;
};
const headerSet = async (i: HeaderSetInput): Promise<HeaderSet> => ({
  method: i.method,
  environment: i.environment,
  headers: {},
  omissions: [],
  blocked: false,
  blockedBy: [],
});

const transport: HmrcRequest = async (url, init) => {
  const u = new URL(url);
  clock += 100;
  const auth = (init.headers as Record<string, string>).Authorization ?? "";
  if (!/^Bearer (access-token-\d+-|application-token-)/.test(auth))
    throw new Error("The fake HMRC was sent no token it issued.");
  let a: Answer;
  if (u.pathname === "/hello/user")
    a = { status: 200, body: { message: "Hello User" } };
  else {
    const m = /^\/organisations\/vat\/(\d{9})\/([a-z]+)$/.exec(u.pathname);
    if (!m) throw new Error(`The fake HMRC has no ${u.pathname}.`);
    a = (answers.get(m[1]) ?? nothing)(
      m[2] as Endpoint,
      Object.fromEntries(u.searchParams),
    );
  }
  return {
    status: a.status,
    headers: new Headers({
      "X-CorrelationId": "c75f40a6-a3df-4429-a697-471eeec46435",
      "Content-Type": "application/json",
    }),
    text: async () => JSON.stringify(a.body),
  };
};

const hmrcClient = (): HmrcClient =>
  new HmrcClient({
    db: p.db,
    environment: "sandbox",
    userTokens: {
      accessToken: async (id) => accessToken(id),
      forget: () => undefined,
    },
    applicationTokens: {
      get: async () => ({ accessToken: APP_TOKEN }),
      forget: () => undefined,
    },
    limiter: { acquire: async () => undefined, pauseFor: () => undefined },
    headerSet,
    request: transport,
    now,
    sleep,
    random: () => 0.5,
    log: logged,
  });

/** One look of the real sync service, then its notifications (P8.61), as the schedule sends them. */
async function look(input: LookInput): Promise<LookResult> {
  const r = await runLook(
    {
      db: p.db,
      environment: "sandbox",
      fetch: hmrcSyncFetch(hmrcClient()),
      now,
      sleep,
      every: () => ({ stop: () => undefined }),
      pcName: "PC-1",
      appVersion: "1.0.0",
    },
    input,
  );
  if (r.runId !== null) notifySyncRun(p.db, r.runId, now());
  return r;
}

// ── The practice ────────────────────────────────────────────────────────────

type Stagger = "1" | "monthly";

async function vatClient(
  vrn: string,
  stagger: Stagger,
  hmrc: Hmrc,
  nino?: string,
): Promise<number> {
  const id = await p.client(
    `Client ${vrns.length + 1} Ltd`,
    {
      yearEnd: { month: 3, day: 31 },
      incorporationDate: "2010-06-02",
      vatNumber: `GB ${vrn}`,
      vatStagger: stagger,
      assignedToId: staff.id,
    },
    ["vat"],
  );
  if (nino) await p.ok("partner", "clients.update", { id, values: { nino } });
  const at = now().toISOString();
  p.db
    .prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`,
    )
    .run(id, connectionId, vatFingerprint(vrn), at, at, at);
  confirmHmrcIdentity(p.db, partner, {
    environment: "sandbox",
    clientId: id,
    now: now(),
  });
  answers.set(vrn, hmrc);
  vrns.push(vrn);
  return id;
}

const at = (day: string): void => {
  clock = Date.parse(`${day}T10:00:00Z`);
  p.setNow(now());
};

// ── What is compared ────────────────────────────────────────────────────────

/** The 07 §29.6 checksum of the deadlines. */
function checksum(): string {
  const rows = p.db
    .prepare(
      "SELECT id, kind, period_end, period_start, source, due_date, status, historic, basis, rule, done_on, not_needed_reason, assignee_id FROM deadlines ORDER BY id",
    )
    .all() as Array<Record<string, unknown>>;
  return createHash("sha256")
    .update(
      rows
        .map((r) =>
          Object.values(r)
            .map((v) => (v === null ? "" : String(v)))
            .join("|"),
        )
        .join("\n"),
    )
    .digest("hex");
}
/** Every deadline column, the times and the writer included: a write of any kind changes it. */
const deadlineRows = (): string =>
  JSON.stringify(p.db.prepare("SELECT * FROM deadlines ORDER BY id").all());
const regenerateAudits = (): number =>
  (
    p.db
      .prepare(
        `SELECT count(*) AS n FROM audit_log WHERE action IN ('deadlines.regenerate', 'deadlines.reversion')`,
      )
      .get() as { n: number }
  ).n;
/** Each stored response's fingerprint: an unchanged answer writes no new snapshot. */
const snapshots = (): string =>
  JSON.stringify(
    p.db
      .prepare(
        "SELECT id, client_id, endpoint, request_key, window_from, window_to, content_hash, state FROM hmrc_snapshots ORDER BY id",
      )
      .all(),
  );
const outcomes = (runId: number | null): Map<number, string> =>
  new Map(
    (
      p.db
        .prepare(
          "SELECT client_id AS c, outcome AS o FROM hmrc_sync_client_results WHERE run_id = ?",
        )
        .all(runId) as Array<{ c: number; o: string }>
    ).map((r) => [r.c, r.o]),
  );

/** Every row HMRC code wrote (07 §29.9), as text. */
const hmrcRows = (): string =>
  JSON.stringify([
    p.db
      .prepare(
        `SELECT * FROM audit_log WHERE (actor_kind = 'system' AND actor_name = ?) OR action LIKE 'hmrc%' ORDER BY id`,
      )
      .all(HMRC_ACTOR.name),
    p.db.prepare("SELECT * FROM hmrc_api_log ORDER BY id").all(),
    p.db
      .prepare(
        `SELECT * FROM notifications WHERE kind LIKE 'hmrc.%' ORDER BY id`,
      )
      .all(),
    p.db
      .prepare(
        `SELECT * FROM data_issues WHERE dedupe_key LIKE 'hmrc%' ORDER BY id`,
      )
      .all(),
    p.db.prepare("SELECT * FROM hmrc_sync_runs ORDER BY id").all(),
    p.db.prepare("SELECT * FROM hmrc_sync_client_results ORDER BY id").all(),
  ]);
/** Every table in the database, every column, as text. */
const wholeDatabase = (): string =>
  JSON.stringify(
    (
      p.db
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
        )
        .all() as Array<{ name: string }>
    ).map((t) => [
      t.name,
      p.db.prepare(`SELECT * FROM "${t.name.replace(/"/g, '""')}"`).all(),
    ]),
  );
/** The database export: every register the data explorer gives a partner, every page. */
function databaseExport(): string {
  const out: unknown[] = [];
  for (const d of catalogue(p.db, partner).domains) {
    for (const t of d.tables) {
      for (let offset = 0; ; ) {
        const page = readRegister(p.db, partner, {
          table: t.table,
          offset,
          limit: 500,
        });
        out.push([t.table, page.columns, page.rows]);
        offset += page.rows.length;
        if (page.rows.length === 0 || offset >= page.total) break;
      }
    }
  }
  return JSON.stringify(out);
}
const logs = (): string => [...logged.lines, ...printed].join("\n");

const word = (s: string): RegExp =>
  new RegExp(`(^|[^0-9A-Za-z#])${s.replace(/[#]/g, "\\#")}([^0-9A-Za-z#]|$)`);
const NINO_SHAPE = /\b[A-CEGHJ-PR-TW-Z]{2}\s?\d{2}\s?\d{2}\s?\d{2}\s?[A-D]\b/;
const found = (text: string, needles: readonly string[]): string[] =>
  needles.filter((n) => text.includes(n));

beforeEach(() => {
  p = practice();
  registerHmrcDeadlineFacts({ packaged: false });
  logged = createMemoryLogger();
  setAppLogger(logged);
  printed = [];
  for (const m of ["log", "info", "warn", "error"] as const)
    vi.spyOn(console, m).mockImplementation(
      (...a: unknown[]) => void printed.push(a.map(String).join(" ")),
    );
  answers = new Map();
  vrns = [];
  at("2018-07-25");
  saveSettings(
    p.db,
    partner,
    {
      environment: "sandbox",
      sandboxClientId: "sandboxClientId0001",
      sandboxClientSecret: SECRET,
    },
    now(),
  );
  setSetting(p.db, "hmrc", FACT_KEYS.feedsDeadlines, "all");
  connectionId = saveConnection(p.db, {
    environment: "sandbox",
    arn: "XARN1234567",
    scopes: ["read:vat"],
    refreshToken: REFRESH_TOKEN,
    grantedAt: now(),
    connectedBy: 1,
  }).id;
  setSetting(p.db, "hmrc", "feeds_deadlines_basis", savedFeedBasis(p.db, savedFeedEnvironment(p.db)));
});
afterEach(() => {
  clearDeadlineFactSources();
  setAppLogger(createConsoleLogger());
  vi.restoreAllMocks();
});

describe("a second run changes nothing, the invariant holds and nothing leaks (07 §29.5, §29.6, §29.9)", () => {
  it("the fixtures hold period keys to look for", () => {
    expect(PERIOD_KEYS.length).toBeGreaterThan(10);
    for (const k of PERIOD_KEYS) expect(k).toMatch(/^[0-9A-Z#]{4}$/);
  });

  it.each(SCENARIOS.map((name, i) => ({ name, opposite: i % 2 === 1 })))(
    "$name (opposite cadence: $opposite)",
    async ({ name, opposite }) => {
      const f = OBLIGATIONS[name];
      at(f.clock!);
      const own: Stagger = f.cadence === "monthly" ? "monthly" : "1";
      const stagger: Stagger = opposite
        ? own === "monthly"
          ? "1"
          : "monthly"
        : own;
      const id = await vatClient(VRN(1), stagger, replay(f), NINOS[0]);
      const book: number[] = [];
      for (let k = 0; k < BOOK_SIZE; k++)
        book.push(
          await vatClient(
            VRN(500 + k),
            "monthly",
            nothing,
            k < 2 ? NINOS[k + 1] : undefined,
          ),
        );
      const all = [id, ...book];

      // The first run: what HMRC has is applied.
      const first = await look({ trigger: "startup", firstLook: true });
      expect(first.outcome).toBe("completed");
      const firstOutcomes = outcomes(first.runId);
      for (const c of all)
        expect(firstOutcomes.get(c), `client ${c} looked at`).toBeDefined();

      // The second run, five hours on, on identical responses, then Recheck all clients.
      const sum = checksum();
      const rows = deadlineRows();
      const audits = regenerateAudits();
      const stored = snapshots();
      clock += 5 * 3_600_000;
      p.setNow(now());
      const second = await look({ trigger: "daily" });
      expect(second.outcome).toBe("completed");
      expect(second.putOff).toEqual([]);
      const secondOutcomes = outcomes(second.runId);
      for (const c of all) {
        // A client HMRC refuses as an insolvent trader (INSOLVENT_TRADER) is not read again for 30 days (07 §27.4, P8.65r); every other client is unchanged.
        expect(secondOutcomes.get(c), `client ${c} the second time`).toBe(
          firstOutcomes.get(c) === "failed" ? undefined : "unchanged",
        );
      }
      expect(snapshots()).toBe(stored);
      expect(second.totals).toMatchObject({
        added: 0,
        closed: 0,
        moved: 0,
        reversioned: 0,
        superseded: 0,
        removed: 0,
        flagged: 0,
        held: 0,
      });
      const recheck = await p.ok("partner", "deadlines.recheck", {});
      expect(recheck).toEqual({
        clients: all.length,
        added: 0,
        removed: 0,
        updated: 0,
      });
      expect(deadlineRows()).toBe(rows);
      expect(regenerateAudits()).toBe(audits);
      expect(checksum()).toBe(sum);
      // Nothing changed, so the run-finished notice says so.
      const finished = p.db
        .prepare(
          `SELECT severity FROM notifications WHERE kind = 'hmrc.syncFinished' AND done_at IS NULL`,
        )
        .all() as Array<{ severity: string }>;
      expect(finished).toHaveLength(1);
      if (![...secondOutcomes.values()].includes("failed"))
        expect(finished[0].severity).toBe("info");

      // The invariant (P8.64): every accepted obligation has its one row, its status agreeing.
      const inv = vatInvariant(p.db, now(), { packaged: false });
      expect(inv.violations).toEqual([]);

      // No leaks: no VRN or NINO in HMRC's own rows or the app log.
      const written = hmrcRows();
      expect(found(written, vrns), "a VRN in HMRC’s rows").toEqual([]);
      expect(found(written, NINOS), "a NINO in HMRC’s rows").toEqual([]);
      expect(written).not.toMatch(NINO_SHAPE);
      expect(found(logs(), vrns), "a VRN in the app log").toEqual([]);
      expect(logs()).not.toMatch(NINO_SHAPE);

      // No token or secret anywhere: the whole database, its export and every log.
      const secrets = [
        SECRET,
        REFRESH_TOKEN,
        APP_TOKEN,
        accessToken(connectionId),
      ];
      const everything = wholeDatabase();
      const exported = databaseExport();
      for (const [where, text] of [
        ["the database", everything],
        ["the database export", exported],
        ["the logs", logs()],
      ] as const) {
        expect(
          found(text, secrets),
          `a token or the secret in ${where}`,
        ).toEqual([]);
        expect(text, `a token in ${where}`).not.toMatch(
          /(access|refresh|application)-token-/,
        );
      }
      // No known sandbox period key in the export or the logs (vat_obligations and the raw snapshots keep them, never shown).
      for (const [where, text] of [
        ["the database export", exported],
        ["the logs", logs()],
      ] as const) {
        expect(
          PERIOD_KEYS.filter((k) => word(k).test(text)),
          `a period key in ${where}`,
        ).toEqual([]);
      }

      // The scans can see: the client records hold the VRNs, the raw tables the period keys HMRC returned, and the export the VAT obligations themselves.
      expect(found(everything, vrns)).toEqual(vrns);
      const returned = listOf(f).map((o) => o.periodKey);
      expect(returned.filter((k) => word(k).test(everything))).toEqual(
        returned,
      );
      if (returned.length) expect(exported).toContain('"vat_obligations"');
      expect(written).toContain('"hmrc.syncFinished"');
    },
  );
});
