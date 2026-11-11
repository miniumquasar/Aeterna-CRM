/**
 * Fault injection: every row of 07 §28's table, each with the test its *Test*
 * column asks for (07 §29.9 "Fault injection"; C10.15a, P8.65a).
 *
 * HMRC is a fake HTTP layer: a transport answering each VRN with bodies in
 * the shape of VAT (MTD) 1.0's answers, behind the real HmrcClient (§26.3's
 * retries, the 401 probe, the API log, the fraud headers), the real token
 * holder where a row is about tokens (a fake token endpoint whose refresh
 * tokens are single use, as HMRC's are), and the real sync service, fact
 * source and deadline rules, on a migrated test database. The clock is
 * injected everywhere: the look's, the client's back-off, the limiter's and
 * the token holder's. Nothing reaches HMRC; the loopback rows bind 127.0.0.1
 * and ::1 only.
 *
 * "Deadlines unchanged" is the checksum of 07 §29.6: the SHA-256 of
 * `id|kind|period_end|period_start|source|due_date|status|historic|basis|rule|done_on|not_needed_reason|assignee_id`
 * in id order.
 *
 * Rows whose behaviour belongs to a task not built yet are `it.todo`, naming
 * the task, so the table stays whole and each becomes a test when its task
 * lands. Every VAT number, ARN, token and period key is made up.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearAllReauth,
  grantReauth,
  type ReauthContext,
} from "@main/auth/reauth";
import { recordChange } from "@main/access/audit";
import { openDatabase, type Db } from "@main/db/connection";
import { migrate } from "@main/db/migrate";
import { MIGRATIONS } from "@main/db/migrations";
import { setSetting } from "@main/db/settings";
import {
  commitImport,
  planImport,
  UndoBlockedError,
  undoImport,
} from "@main/import/core/engine";
import type { RowIntent } from "@main/import/core/project";
import {
  FACT_KEYS,
  confirmHmrcIdentity,
  feedsDeadlines,
  hmrcDeadlineFacts,
  groupIssueKey,
  nameVatFilingClient,
  registerHmrcDeadlineFacts,
  sharedIssueKey,
  vatFingerprint,
} from "@main/integrations/hmrc";
import { getLiabilities, OBLIGATIONS_PATH } from "@main/integrations/hmrc/apis/vat";
import { profileFor } from "@main/integrations/hmrc/config";
import {
  getConnection,
  readRefreshState,
  saveConnection,
} from "@main/integrations/hmrc/connections";
import {
  buildHeaderSet,
  HEADERS_BLOCKED_MESSAGE,
  type AgreedOmission,
  type HeaderSet,
  type HeaderSetInput,
} from "@main/integrations/hmrc/fph/headers";
import {
  HmrcCallError,
  HmrcClient,
  MAINTENANCE_RETRY_MS,
  type UserTokenSource,
} from "@main/integrations/hmrc/http/client";
import { HmrcRateLimiter } from "@main/integrations/hmrc/http/limiter";
import {
  DEPRECATION_KIND,
  RECONNECT_KIND,
  notifyReconnect,
} from "@main/integrations/hmrc/notices";
import {
  signInToHmrc,
  type HmrcRequest,
} from "@main/integrations/hmrc/oauth/authorize";
import {
  CALLBACK_PATH,
  CANCELLED_MESSAGE,
  HmrcSignInError,
  openHmrcLoopback,
  portBusyMessage,
} from "@main/integrations/hmrc/oauth/loopback";
import {
  HmrcConnectionTokens,
  needsReconnect,
} from "@main/integrations/hmrc/oauth/refresh";
import type {
  HmrcPlatform,
  HmrcResponse,
} from "@main/integrations/hmrc/platform";
import {
  checkAuthorisation,
  type RelationshipDeps,
} from "@main/integrations/hmrc/relationships";
import { KEYS } from "@main/integrations/hmrc/settings";
import {
  STALE_HEARTBEAT_MS,
  getRun,
} from "@main/integrations/hmrc/sync/ledger";
import { pastFilingGrace } from "@main/integrations/hmrc/sync/schedule";
import {
  BUSY_MESSAGE,
  CLOCK_MESSAGE,
  READ_ONLY_MESSAGE,
  RECEIPT_MISSING_KIND,
  RECONNECT_MESSAGE,
  REJECTED_KIND,
  dueClients,
  hmrcSyncFetch,
  plannedCalls,
  receiptMissingIssueKey,
  receiptMissingTitle,
  rejectedIssueKey,
  runLook,
  type LookInput,
  type LookResult,
  type SyncDeps,
} from "@main/integrations/hmrc/sync/service";
import { acceptHeld } from "@main/integrations/hmrc/sync/shadow";
import {
  PARSER_VERSION,
  reparseStored,
} from "@main/integrations/hmrc/sync/store";
import {
  BLOCKED_MESSAGE,
  VAT_AGENT_DECLARATION_VERSION,
  checkUnsettledReturns,
  markSendingReturnsUnknown,
  submitVatReturn,
  type SubmitVatReturnInput,
  type VatReturnDeps,
} from "@main/integrations/hmrc/vat-return";
import {
  clearDeadlineFactSources,
  clearDeadlineFiledListeners,
  regenerateAllDeadlines,
  registerDeadlineFiledListener,
} from "@main/records/compliance";
import { todayInLondon } from "@shared/domain/dates";
import { DEADLINE_RULES_VERSION } from "@shared/domain/deadlines";
import { addClient, TEST_DB_KEY } from "../../../helpers/db";
import {
  NOW,
  manager,
  partner,
  practice,
  staff,
  type Practice,
} from "../../compliance/helpers";
import { feedBasis as savedFeedBasis } from "@main/integrations/hmrc/sync/facts";
import { currentEnvironment as savedFeedEnvironment } from "@main/integrations/hmrc/settings";

// ── The fake HMRC ───────────────────────────────────────────────────────────

/** One answer: a status, a JSON body, and any headers beyond the correlation id. */
interface Answer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}
/** What HMRC is asked for one VRN. */
interface Ask {
  endpoint: string;
  query: Record<string, string>;
  connectionId: number;
  method: string;
}
/** HMRC for one VRN; throwing plays a lost network. */
type Hmrc = (a: Ask) => Answer;

interface Obligation {
  periodKey: string;
  start: string;
  end: string;
  due: string;
  status: "O" | "F";
  received?: string;
}

/** The quarter to 30 Sep 2026 (stagger 1), due 7 Nov 2026: outstanding on the practice's day, 27 Oct 2026. */
const Q3: Obligation = {
  periodKey: "26C3",
  start: "2026-07-01",
  end: "2026-09-30",
  due: "2026-11-07",
  status: "O",
};
/** The quarter to 30 Jun 2026, received on 5 Aug 2026. */
const Q2: Obligation = {
  periodKey: "26C2",
  start: "2026-04-01",
  end: "2026-06-30",
  due: "2026-08-07",
  status: "F",
  received: "2026-08-05",
};

const NOTHING_HELD: Answer = {
  status: 404,
  body: {
    code: "MATCHING_RESOURCE_NOT_FOUND",
    message: "A resource matching the request could not be found.",
  },
};
const err = (status: number, code: string): Answer => ({
  status,
  body: { code, message: "HMRC says no" },
});

/** HMRC answering with these obligations (the open ones, and the fulfilled ones a window overlaps), and nothing held for the rest. */
const holding =
  (obligations: Obligation[]): Hmrc =>
  ({ endpoint, query: q }) => {
    if (endpoint !== "obligations") return NOTHING_HELD;
    const list = obligations.filter(
      (o) =>
        (!q.status || o.status === q.status) &&
        (!q.from || (o.end >= q.from && o.start <= q.to)),
    );
    return { status: 200, body: { obligations: list } };
  };
const fine = holding([Q2, Q3]);
const always =
  (a: Answer): Hmrc =>
  () =>
    a;

let p: Practice;
let clock: number;
let answers: Map<string, Hmrc>;
let probe: Answer;
/** Every request the transport took, in order. */
let seen: Array<{
  vrn: string | null;
  path: string;
  status: number | null;
  at: number;
  method: string;
}>;
let serial: number;
let connectionId: number;
/** The `Gov-Client-User-IDs` each HMRC call carried (not the token endpoint's), in order. */
let userIdsSent: Array<string | undefined>;

// The token endpoint: a refresh token is single use, as HMRC's is; each refresh issues the next pair.
let liveRefresh: string;
let issued: number;
let tokenRequests: number;
/** Set to answer the next token request(s) with this first. */
let tokenQueue: Answer[];

const now = (): Date => new Date(clock);
const sleep = async (ms: number): Promise<void> => {
  clock += ms;
};
const CREDS = { clientId: "client-made-up", clientSecret: "secret-made-up" };
const json = (a: Answer): HmrcResponse => {
  const text = a.body === undefined ? "" : JSON.stringify(a.body);
  return {
    status: a.status,
    headers: new Headers({
      "X-CorrelationId": "c75f40a6-a3df-4429-a697-471eeec46435",
      "Content-Type": "application/json",
      ...a.headers,
    }),
    text: async () => text,
  };
};

const transport: HmrcRequest = async (url, init) => {
  const u = new URL(url);
  clock += 100;
  const form =
    typeof init.body === "string" && init.body.includes("grant_type=")
      ? new URLSearchParams(init.body)
      : null;
  if (form) {
    tokenRequests += 1;
    seen.push({
      vrn: null,
      path: "token",
      status: null,
      at: clock,
      method: init.method,
    });
    const queued = tokenQueue.shift();
    if (queued) return json(queued);
    if (form.get("refresh_token") !== liveRefresh)
      return json({
        status: 400,
        body: {
          error: "invalid_grant",
          error_description: "refresh token is invalid",
        },
      });
    issued += 1;
    liveRefresh = `rt-${issued}`;
    return json({
      status: 200,
      body: {
        access_token: `at-${issued}`,
        refresh_token: liveRefresh,
        expires_in: 14400,
        scope: "read:vat write:vat hello",
        token_type: "bearer",
      },
    });
  }
  const auth = (init.headers as Record<string, string>).Authorization ?? "";
  const connection = Number(/c(\d+)$/.exec(auth)?.[1] ?? connectionId);
  let a: Answer;
  let vrn: string | null = null;
  const entry: (typeof seen)[number] = {
    vrn,
    path: u.pathname.replace(/\d{9}/, "{vrn}"),
    status: null,
    at: clock,
    method: init.method,
  };
  seen.push(entry);
  userIdsSent.push(
    (init.headers as Record<string, string>)["Gov-Client-User-IDs"],
  );
  if (u.pathname === "/hello/user") a = probe;
  else {
    const m = /^\/organisations\/vat\/(\d{9})\/([a-z]+)(\/[0-9A-Z#]{4})?$/.exec(
      u.pathname,
    );
    if (!m) throw new Error(`The fake HMRC has no ${u.pathname}.`);
    vrn = m[1];
    entry.vrn = vrn;
    a = (answers.get(vrn) ?? always(NOTHING_HELD))({
      endpoint: m[3] ? "return" : m[2],
      query: Object.fromEntries(u.searchParams),
      connectionId: connection,
      method: init.method,
    });
  }
  entry.status = a.status;
  return json(a);
};

const headerSet = async (i: HeaderSetInput): Promise<HeaderSet> => ({
  method: i.method,
  environment: i.environment,
  headers: {},
  omissions: [],
  blocked: false,
  blockedBy: [],
});
/** A token holder that never refreshes: each connection's token names it. */
const fixedTokens: UserTokenSource = {
  accessToken: async (id) => `at-c${id}`,
  forget: () => undefined,
};
const noLimit = { acquire: async () => undefined, pauseFor: () => undefined };

function hmrcClient(
  o: {
    db?: Db;
    tokens?: UserTokenSource;
    limiter?: ConstructorParameters<typeof HmrcClient>[0]["limiter"];
    headerSet?: (i: HeaderSetInput) => Promise<HeaderSet>;
    environment?: "sandbox" | "production";
  } = {},
): HmrcClient {
  return new HmrcClient({
    db: o.db ?? p.db,
    environment: o.environment ?? "sandbox",
    userTokens: o.tokens ?? fixedTokens,
    applicationTokens: {
      get: async () => ({ accessToken: "app" }),
      forget: () => undefined,
    },
    limiter: o.limiter ?? noLimit,
    headerSet: o.headerSet ?? headerSet,
    request: transport,
    now,
    sleep,
    random: () => 0.5,
  });
}

/** The real token holder, over the fake token endpoint. */
const realTokens = (
  db: Db = p.db,
  over: Partial<ConstructorParameters<typeof HmrcConnectionTokens>[0]> = {},
): HmrcConnectionTokens =>
  new HmrcConnectionTokens({
    db,
    credentials: () => CREDS,
    request: transport,
    now,
    sleep,
    leaseOwner: "pc-1:100",
    ...over,
  });

/** One look of the real sync service, through the real HTTP client. */
const look = (
  input: LookInput,
  over: Partial<SyncDeps> = {},
  client: HmrcClient = hmrcClient(),
): Promise<LookResult> =>
  runLook(
    {
      db: p.db,
      environment: "sandbox",
      fetch: hmrcSyncFetch(client),
      now,
      sleep,
      every: () => ({ stop: () => undefined }),
      pcName: "PC-1",
      appVersion: "1.0.0",
      ...over,
    },
    input,
  );

const VRN = (n: number): string => String(100000000 + n);

/** A partner in a database of its own (a second PC's file has no seeded people): the batch's Gov-Client-User-IDs names who connected (P8.65g). */
const aPerson = (db: Db): number =>
  Number(
    db
      .prepare(
        "INSERT INTO users (username, name, role) VALUES ('pat.partner', 'Pat Partner', 'partner')",
      )
      .run().lastInsertRowid,
  );

/** A connected agent services account (made-up ARN). */
const connect = (arn = "XARN1234567", refreshToken = "rt-0"): number =>
  saveConnection(p.db, {
    environment: "sandbox",
    arn,
    scopes: ["read:vat", "write:vat", "hello"],
    refreshToken,
    grantedAt: now(),
    connectedBy: partner.id,
  }).id;

/** A VAT client on stagger 1, authorised under the connection with its identity confirmed, answered by `hmrc`. */
async function vatClient(o: {
  vrn: string;
  hmrc: Hmrc;
  connection?: number;
  name?: string;
}): Promise<number> {
  const k = ++serial;
  const id = await p.client(
    o.name ?? `Client ${k} Ltd`,
    {
      yearEnd: { month: 3, day: 31 },
      incorporationDate: "2010-06-02",
      vatNumber: `GB ${o.vrn}`,
      vatStagger: "1",
      assignedToId: staff.id,
    },
    ["vat"],
  );
  const at = now().toISOString();
  p.db
    .prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`,
    )
    .run(id, o.connection ?? connectionId, vatFingerprint(o.vrn), at, at, at);
  confirmHmrcIdentity(p.db, partner, {
    environment: "sandbox",
    clientId: id,
    now: now(),
  });
  answers.set(o.vrn, o.hmrc);
  return id;
}

/** Sets the clock (the practice's too). */
const setClock = (iso: string): void => {
  clock = Date.parse(iso);
  p.setNow(now());
};

/** The 07 §29.6 checksum of the deadlines (one client's, or all). */
function checksum(db: Db = p.db, clientId?: number): string {
  const rows = db
    .prepare(
      `SELECT id, kind, period_end, period_start, source, due_date, status, historic, basis, rule, done_on, not_needed_reason, assignee_id FROM deadlines ${clientId === undefined ? "" : "WHERE client_id = ?"} ORDER BY id`,
    )
    .all(...(clientId === undefined ? [] : [clientId])) as Array<
    Record<string, unknown>
  >;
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

interface Row {
  id: number;
  period_end: string;
  due_date: string;
  status: string;
  rule: string;
  done_on: string | null;
}
const vatRows = (clientId: number): Row[] =>
  p.db
    .prepare(
      `SELECT id, period_end, due_date, status, rule, done_on FROM deadlines WHERE client_id = ? AND kind = 'vat_return' ORDER BY period_end, id`,
    )
    .all(clientId) as Row[];
const isHmrc = (r: Row): boolean => r.rule.startsWith("vat.hmrc@");
const openIssues = (clientId: number): string[] =>
  (
    p.db
      .prepare(
        `SELECT dedupe_key FROM data_issues WHERE client_id = ? AND status IN ('open', 'in_progress') ORDER BY dedupe_key`,
      )
      .all(clientId) as Array<{ dedupe_key: string }>
  ).map((r) => r.dedupe_key);
const resultOf = (
  runId: number | null,
  clientId: number,
): { outcome: string; error_code: string | null } | undefined =>
  p.db
    .prepare(
      "SELECT outcome, error_code FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?",
    )
    .get(runId, clientId) as
    | { outcome: string; error_code: string | null }
    | undefined;
const relationships = (): unknown[] =>
  p.db.prepare("SELECT * FROM hmrc_relationships ORDER BY id").all();
const snapshots = (): Record<string, number> =>
  Object.fromEntries(
    (
      p.db
        .prepare(
          "SELECT state, count(*) AS n FROM hmrc_snapshots GROUP BY state",
        )
        .all() as Array<{ state: string; n: number }>
    ).map((r) => [r.state, r.n]),
  );
const due = (): number[] =>
  dueClients(p.db, "sandbox", now()).map((d) => d.clientId);
const connectionStatus = (id = connectionId): string | undefined =>
  getConnection(p.db, id)?.status;

beforeEach(() => {
  p = practice();
  registerHmrcDeadlineFacts({ packaged: false });
  setSetting(p.db, "hmrc", "environment", "sandbox");
  setSetting(p.db, "hmrc", FACT_KEYS.feedsDeadlines, "all");
  answers = new Map();
  seen = [];
  userIdsSent = [];
  serial = 0;
  probe = { status: 200, body: { message: "Hello User" } };
  liveRefresh = "rt-0";
  issued = 0;
  tokenRequests = 0;
  tokenQueue = [];
  setClock("2026-10-27T10:00:00Z");
  connectionId = connect();
  setSetting(p.db, "hmrc", "feeds_deadlines_basis", savedFeedBasis(p.db, savedFeedEnvironment(p.db)));
});
afterEach(() => {
  clearDeadlineFactSources();
  clearDeadlineFiledListeners();
});

// ── Tokens ──────────────────────────────────────────────────────────────────

describe("§28 refresh race (refresh tokens are single use; parallel refreshes fail)", () => {
  it("20 concurrent calls with an expired token make exactly one token request; the stored token is the last issued", async () => {
    const tokens = realTokens();
    const got = await Promise.all(
      Array.from({ length: 20 }, () => tokens.accessToken(connectionId)),
    );
    expect(tokenRequests).toBe(1);
    expect(new Set(got)).toEqual(new Set(["at-1"]));
    expect(readRefreshState(p.db, connectionId)?.refreshToken).toBe(
      liveRefresh,
    );
    expect(liveRefresh).toBe("rt-1");

    // Refreshed 5 minutes before it ends, again as one request for every caller.
    clock += 4 * 3_600_000 - 4 * 60_000;
    await Promise.all(
      Array.from({ length: 20 }, () => tokens.accessToken(connectionId)),
    );
    expect(tokenRequests).toBe(2);
    expect(readRefreshState(p.db, connectionId)?.refreshToken).toBe("rt-2");
  });

  it('HMRC’s "already in progress": wait 2 s, read the row again, and refresh with what it holds', async () => {
    tokenQueue.push({
      status: 400,
      body: {
        error: "invalid_request",
        error_description: "Refresh operation is already in progress",
      },
    });
    const waits: number[] = [];
    const tokens = realTokens(p.db, {
      sleep: async (ms) => void (waits.push(ms), (clock += ms)),
    });
    expect(await tokens.accessToken(connectionId)).toBe("at-1");
    expect(waits).toEqual([2_000]);
    expect(tokenRequests).toBe(2);
    expect(readRefreshState(p.db, connectionId)?.refreshToken).toBe("rt-1");
  });
});

describe("§28 crash after HMRC issued a new refresh token but before it was saved", () => {
  it("next start shows needs reconnect, deadlines unchanged, no error dialog", async () => {
    const a = await vatClient({ vrn: VRN(1), hmrc: fine });
    await look({ trigger: "startup" });
    const before = checksum();
    expect(vatRows(a).some(isHmrc)).toBe(true);

    // The save of the rotated token throws: the token HMRC issued is lost.
    const crashing = realTokens(p.db, {
      store: () => {
        throw new Error("The app stopped.");
      },
    });
    clock += 5 * 3_600_000;
    const r = await look(
      { trigger: "daily" },
      {},
      hmrcClient({ tokens: crashing }),
    );
    expect(r).toMatchObject({
      outcome: "stopped",
      stopReason: "needs_reconnect",
      applied: [],
    });
    expect(tokenRequests).toBe(1);
    expect(connectionStatus()).toBe("needs_reconnect");
    expect(checksum()).toBe(before);

    // The next start: a fresh token holder sends nothing and says reconnect, an expected state, not an error.
    const next = realTokens();
    const e = await next.accessToken(connectionId).catch((x: unknown) => x);
    expect(needsReconnect(e)).toBe(true);
    expect(tokenRequests).toBe(1);
    const again = await look(
      { trigger: "startup", firstLook: true },
      {},
      hmrcClient({ tokens: next }),
    );
    expect(again).toMatchObject({
      outcome: "refused",
      message: RECONNECT_MESSAGE,
    });
    expect(checksum()).toBe(before);
    // Partners and managers are told, once.
    expect(notifyReconnect(p.db, "sandbox", now()).raised).toBe(1);
    expect(notifyReconnect(p.db, "sandbox", now()).raised).toBe(0);
    expect(
      p.db
        .prepare("SELECT audience, title FROM notifications WHERE kind = ?")
        .all(RECONNECT_KIND),
    ).toEqual([{ audience: "managers", title: "Reconnect to HMRC" }]);
  });
});

describe("§28 the 18-month grant expires", () => {
  it("warns at 60, 30 and 7 days; at +17 months a warning is up; at +18 months it is reconnect, with no token request", async () => {
    const granted = clock;
    const expires = Date.parse(
      getConnection(p.db, connectionId)!.grantExpiresAt,
    );
    const raisedAt = (ms: number): number => {
      clock = ms;
      return notifyReconnect(p.db, "sandbox", now()).raised;
    };
    const open = (): unknown[] =>
      p.db
        .prepare(
          "SELECT title, severity FROM notifications WHERE kind = ? AND done_at IS NULL",
        )
        .all(RECONNECT_KIND);
    expect(raisedAt(expires - 61 * 86_400_000)).toBe(0);
    expect(raisedAt(expires - 60 * 86_400_000)).toBe(1);
    expect(raisedAt(expires - 45 * 86_400_000)).toBe(0);

    // +17 months: a month left; the 60-day warning is the one up, and the connection still refreshes.
    expect(raisedAt(Date.UTC(2028, 2, 27, 10))).toBe(0);
    expect(granted).toBe(Date.UTC(2026, 9, 27, 10));
    expect(open()).toEqual([
      { title: "HMRC authority ends on 27 Apr 2028", severity: "warning" },
    ]);
    const tokens = realTokens();
    expect(await tokens.accessToken(connectionId)).toBe("at-1");

    expect(raisedAt(expires - 30 * 86_400_000)).toBe(1);
    expect(raisedAt(expires - 7 * 86_400_000)).toBe(1);
    expect(raisedAt(expires - 6 * 86_400_000)).toBe(0);
    expect(open()).toEqual([
      { title: "HMRC authority ends on 27 Apr 2028", severity: "danger" },
    ]);

    // +18 months: the grant has run out; the refresh is not sent, the connection needs reconnecting.
    clock = expires;
    tokens.forget();
    const e = await tokens.accessToken(connectionId).catch((x: unknown) => x);
    expect(needsReconnect(e)).toBe(true);
    expect(tokenRequests).toBe(1);
    expect(connectionStatus()).toBe("needs_reconnect");
    expect(notifyReconnect(p.db, "sandbox", now()).raised).toBe(1);
  });
});

// ── HMRC's refusals ─────────────────────────────────────────────────────────

describe("§28 authority revoked; scope missing; application not subscribed", () => {
  it.each([
    [
      "401 after a fresh refresh and a failed probe",
      err(401, "INVALID_CREDENTIALS"),
      err(401, "INVALID_CREDENTIALS"),
      "needs_reconnect",
      "needs_reconnect",
    ],
    [
      "403 INVALID_SCOPE",
      err(403, "INVALID_SCOPE"),
      { status: 200, body: { message: "Hello User" } },
      "error",
      "connected",
    ],
    [
      "403 RESOURCE_FORBIDDEN",
      err(403, "RESOURCE_FORBIDDEN"),
      { status: 200, body: { message: "Hello User" } },
      "error",
      "connected",
    ],
  ] as const)(
    "%s: the run stops, no relationship row changes, and no client is marked not authorised",
    async (_what, answer, probed, stopReason, status) => {
      probe = probed;
      const a = await vatClient({ vrn: VRN(1), hmrc: always(answer) });
      const b = await vatClient({ vrn: VRN(2), hmrc: fine });
      const rows = relationships();
      const before = checksum();
      const r = await look({ trigger: "startup" });
      expect(r).toMatchObject({ outcome: "stopped", stopReason, applied: [] });
      expect(r.putOff).toContain(b);
      expect(resultOf(r.runId, a)).toMatchObject({
        outcome: "failed",
        error_code: answer.body && (answer.body as { code: string }).code,
      });
      expect(relationships()).toEqual(rows);
      expect(checksum()).toBe(before);
      expect(connectionStatus()).toBe(status);
      expect(
        p.db
          .prepare(
            `SELECT count(*) AS n FROM agent_authorisations WHERE status <> 'active'`,
          )
          .get(),
      ).toEqual({ n: 0 });
    },
  );
});

describe("§28 429 throttling (3 requests a second per application, shared by every firm)", () => {
  it("a fake clock under the real limiter: never more than 3 calls in a second, with HMRC answering 429 to half the calls; the run completes", async () => {
    const limiter = new HmrcRateLimiter({
      now: () => clock,
      setTimer: (fn, ms) => {
        const at = clock + ms;
        void Promise.resolve().then(() => {
          clock = Math.max(clock, at);
          fn();
        });
        return at;
      },
      clearTimer: () => undefined,
    });
    let n = 0;
    const halfThrottled: Hmrc = (ask) =>
      ++n % 2 === 0 ? err(429, "MESSAGE_THROTTLED_OUT") : fine(ask);
    const ids: number[] = [];
    for (let k = 0; k < 4; k++)
      ids.push(await vatClient({ vrn: VRN(10 + k), hmrc: halfThrottled }));
    const r = await look({ trigger: "startup" }, {}, hmrcClient({ limiter }));
    expect(r.outcome).toBe("completed");
    expect(r.applied).toEqual(ids);
    expect(seen.filter((s) => s.status === 429).length).toBeGreaterThan(5);
    const times = seen.map((s) => s.at).sort((x, y) => x - y);
    for (const t of times)
      expect(
        times.filter((u) => u >= t && u < t + 1000).length,
      ).toBeLessThanOrEqual(3);
  });

  it("a client still throttled after five tries is put off: synced or still due, and no deadline of a client put off is touched", async () => {
    const throttled = [
      await vatClient({
        vrn: VRN(1),
        hmrc: always(err(429, "MESSAGE_THROTTLED_OUT")),
      }),
      await vatClient({
        vrn: VRN(2),
        hmrc: always(err(429, "MESSAGE_THROTTLED_OUT")),
      }),
    ];
    const synced = [
      await vatClient({ vrn: VRN(3), hmrc: fine }),
      await vatClient({ vrn: VRN(4), hmrc: fine }),
    ];
    const untouched = throttled.map((id) => checksum(p.db, id));
    const r = await look({ trigger: "startup" });
    expect(r.outcome).toBe("completed");
    expect(r.applied).toEqual(synced);
    for (const id of throttled)
      expect(resultOf(r.runId, id)).toEqual({
        outcome: "failed",
        error_code: "MESSAGE_THROTTLED_OUT",
      });
    expect(seen.filter((s) => s.status === 429)).toHaveLength(10);
    expect(throttled.map((id) => checksum(p.db, id))).toEqual(untouched);
    expect(due()).toEqual(throttled);
  });

  it("21 throttles stop the run, and the clients not reached stay due for the next look", async () => {
    const ids: number[] = [];
    for (let k = 0; k < 23; k++)
      ids.push(
        await vatClient({
          vrn: VRN(20 + k),
          hmrc: always(err(429, "MESSAGE_THROTTLED_OUT")),
        }),
      );
    const before = checksum();
    const r = await look({ trigger: "startup" });
    expect(r).toMatchObject({
      outcome: "stopped",
      stopReason: "error",
      message:
        "HMRC is throttling the sync; it will try again at the next look.",
    });
    expect(getRun(p.db, r.runId!)).toMatchObject({ throttled: 21 });
    expect(r.putOff).toEqual(ids.slice(21));
    expect(seen.filter((s) => s.vrn === VRN(42))).toEqual([]);
    expect(due()).toEqual(ids);
    expect(checksum()).toBe(before);
  });
});

describe("§28 5xx and maintenance", () => {
  it("two 500s then a 200 succeeds", async () => {
    let fails = 2;
    const id = await vatClient({
      vrn: VRN(1),
      hmrc: (ask) =>
        ask.endpoint === "obligations" &&
        ask.query.status === "O" &&
        fails-- > 0
          ? err(500, "SERVER_ERROR")
          : fine(ask),
    });
    const r = await look({ trigger: "startup" });
    expect(r.applied).toEqual([id]);
    expect(
      seen.filter((s) => s.path.endsWith("/obligations")).map((s) => s.status),
    ).toEqual([500, 500, 200, 200]);
    expect(
      vatRows(id)
        .filter(isHmrc)
        .map((d) => d.period_end),
    ).toEqual([Q2.end, Q3.end]);
  });

  it("five clients in error stop the run; deadlines checksum unchanged", async () => {
    const failing: number[] = [];
    for (let k = 0; k < 5; k++)
      failing.push(
        await vatClient({
          vrn: VRN(1 + k),
          hmrc: always(err(500, "SERVER_ERROR")),
        }),
      );
    const last = await vatClient({ vrn: VRN(9), hmrc: fine });
    const before = checksum();
    const r = await look({ trigger: "startup" });
    expect(r).toMatchObject({
      outcome: "stopped",
      stopReason: "error",
      message:
        "HMRC answered with server errors for five clients; the rest stay due.",
      applied: [],
    });
    expect(r.putOff).toEqual([last]);
    expect(seen.filter((s) => s.vrn === VRN(9))).toEqual([]);
    expect(checksum()).toBe(before);
    expect(due()).toEqual([...failing, last]);
  });

  it("503 maintenance stops the run and reschedules it in 60 minutes; deadlines checksum unchanged", async () => {
    const a = await vatClient({
      vrn: VRN(1),
      hmrc: always(err(503, "SCHEDULED_MAINTENANCE")),
    });
    const b = await vatClient({ vrn: VRN(2), hmrc: fine });
    const before = checksum();
    const r = await look({ trigger: "startup" });
    expect(r).toMatchObject({
      outcome: "stopped",
      stopReason: "error",
      applied: [],
      putOff: [b],
    });
    expect(resultOf(r.runId, a)).toEqual({
      outcome: "failed",
      error_code: "SCHEDULED_MAINTENANCE",
    });
    expect(checksum()).toBe(before);
    const e = await hmrcClient()
      .call({
        api: "vat",
        method: "GET",
        path: "/organisations/vat/{vrn}/obligations",
        params: { vrn: VRN(1) },
        query: { status: "O" },
        connectionId,
        kind: "batch",
      })
      .catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HmrcCallError);
    expect(e).toMatchObject({
      outcome: "maintenance",
      stopsRun: true,
      retryInMs: MAINTENANCE_RETRY_MS,
    });
    expect(MAINTENANCE_RETRY_MS).toBe(60 * 60_000);
  });
});

describe("§28 network, proxy or TLS loss mid-run", () => {
  it("the transport throws from client 7 of 20: clients 1–6 applied (breaker not tripped), 7–20 due, the next look resumes at 7", async () => {
    let lost = false;
    const ids: number[] = [];
    for (let k = 0; k < 20; k++) {
      const n = k;
      ids.push(
        await vatClient({
          vrn: VRN(100 + n),
          hmrc: (ask) => {
            if (lost && n >= 6) throw new TypeError("fetch failed");
            return fine(ask);
          },
        }),
      );
    }
    lost = true;
    const r = await look({ trigger: "startup" });
    expect(r.outcome).toBe("stopped");
    expect(r.applied).toEqual(ids.slice(0, 6));
    expect(r.held).toEqual([]);
    for (const id of ids.slice(0, 6))
      expect(vatRows(id).filter(isHmrc)).toHaveLength(2);
    for (const id of ids.slice(6)) expect(vatRows(id).some(isHmrc)).toBe(false);
    expect(snapshots().pending ?? 0).toBe(0);
    expect(due()).toEqual(ids.slice(6));

    lost = false;
    seen = [];
    clock += 10 * 60_000;
    const next = await look({ trigger: "daily" });
    expect(next.outcome).toBe("completed");
    expect(seen.find((s) => s.vrn !== null)?.vrn).toBe(VRN(106));
    expect(next.applied).toEqual(ids.slice(6));
  });
});

describe("§28 the app quits mid-run", () => {
  it("stopped during phase 1: the next start marks the run interrupted, discards its pending snapshots, and nothing is half-written", async () => {
    const ids = [
      await vatClient({ vrn: VRN(1), hmrc: fine }),
      await vatClient({ vrn: VRN(2), hmrc: fine }),
    ];
    const before = checksum();
    let quit = false;
    // The app stops while the second client is fetched: its call never returns.
    const quitting: HmrcRequest = async (url, init) => {
      if (quit) return new Promise<HmrcResponse>(() => undefined);
      return transport(url, init);
    };
    answers.set(VRN(2), (ask) => {
      quit = true;
      return fine(ask);
    });
    const client = new HmrcClient({
      db: p.db,
      environment: "sandbox",
      userTokens: fixedTokens,
      applicationTokens: {
        get: async () => ({ accessToken: "app" }),
        forget: () => undefined,
      },
      limiter: noLimit,
      headerSet,
      request: quitting,
      now,
      sleep,
    });
    const hung = look({ trigger: "startup" }, {}, client);
    for (let i = 0; i < 50 && !quit; i++)
      await new Promise((r) => setTimeout(r, 0));
    expect(quit).toBe(true);
    void hung;
    const old = (
      p.db
        .prepare(`SELECT id FROM hmrc_sync_runs WHERE outcome = 'running'`)
        .get() as { id: number }
    ).id;
    // Phase 1 wrote only the first client's pending snapshots; nothing is applied.
    expect(snapshots()).toEqual({ pending: 6 });
    expect(checksum()).toBe(before);

    // The next start, after the heartbeat went stale.
    clock += STALE_HEARTBEAT_MS + 60_000;
    const r = await look({ trigger: "startup", firstLook: true });
    expect(r.outcome).toBe("completed");
    expect(getRun(p.db, old)).toMatchObject({ outcome: "interrupted" });
    expect(r.applied).toEqual(ids);
    expect(snapshots().pending ?? 0).toBe(0);
  });

  it("stopped during phase 2: the client applied stays whole, the rest stay due, and the next start marks it interrupted", async () => {
    const ids = [
      await vatClient({ vrn: VRN(1), hmrc: fine }),
      await vatClient({ vrn: VRN(2), hmrc: fine }),
      await vatClient({ vrn: VRN(3), hmrc: fine }),
    ];
    const before = ids.map((id) => checksum(p.db, id));
    let applied = 0;
    // Between clients in phase 2 the look yields (sleep(0)); the app stops at the first of them.
    const hung = look(
      { trigger: "startup" },
      {
        sleep: async (ms) => {
          if (ms === 0 && ++applied >= 1)
            return new Promise<void>(() => undefined);
          clock += ms;
        },
      },
    );
    for (let i = 0; i < 200 && applied === 0; i++)
      await new Promise((r) => setTimeout(r, 0));
    void hung;
    expect(applied).toBe(1);
    expect(vatRows(ids[0]).filter(isHmrc)).toHaveLength(2);
    for (const [k, id] of ids.slice(1).entries())
      expect(checksum(p.db, id)).toBe(before[k + 1]);
    expect(snapshots()).toMatchObject({ pending: 12 });

    clock += STALE_HEARTBEAT_MS + 60_000;
    const r = await look({ trigger: "startup", firstLook: true });
    expect(
      p.db.prepare(`SELECT outcome FROM hmrc_sync_runs ORDER BY id`).all(),
    ).toEqual([{ outcome: "interrupted" }, { outcome: "completed" }]);
    expect(snapshots().pending ?? 0).toBe(0);
    expect(r.applied).toEqual(ids.slice(1));
  });
});

describe("§28 clock skew, time zone, the clocks changing", () => {
  it.each([
    ["2026-06-30T23:30:00Z", "2026-07-01"],
    ["2026-03-29T00:59:00Z", "2026-03-29"],
    ["2026-03-29T01:01:00Z", "2026-03-29"],
    ["2026-10-25T00:59:00Z", "2026-10-25"],
    ["2026-10-25T01:01:00Z", "2026-10-25"],
    ["2026-12-31T23:30:00Z", "2026-12-31"],
  ])(
    "%s is %s in London, and the windows the sync asks for end on it",
    (instant, london) => {
      const at = new Date(instant);
      expect(todayInLondon(at)).toBe(london);
      const id = addClient(p.db, { code: "T001" });
      const windows = plannedCalls(p.db, "sandbox", id, at).filter(
        (c) => c.window !== null,
      );
      expect(windows.length).toBeGreaterThan(0);
      for (const c of windows) expect(c.send.to).toBe(london);
    },
  );

  it('liabilities "to" = today in London, retried once with yesterday on DATE_TO_INVALID', async () => {
    setClock("2026-06-30T23:30:00Z");
    const asked: string[] = [];
    answers.set(VRN(1), ({ query }) => {
      asked.push(query.to);
      return query.to === "2026-07-01"
        ? err(400, "DATE_TO_INVALID")
        : { status: 200, body: { liabilities: [] } };
    });
    expect(
      await getLiabilities(
        hmrcClient(),
        { connectionId, vrn: VRN(1) },
        { from: "2026-04-01" },
        { kind: "batch", now },
      ),
    ).toEqual([]);
    expect(asked).toEqual(["2026-07-01", "2026-06-30"]);
  });

  it("a clock 2 days fast refuses: nothing is applied", async () => {
    const id = await vatClient({
      vrn: VRN(1),
      hmrc: (ask) => ({
        ...fine(ask),
        headers: { Date: new Date(clock - 2 * 86_400_000).toUTCString() },
      }),
    });
    const before = checksum();
    const r = await look({ trigger: "startup" });
    expect(r).toMatchObject({
      outcome: "stopped",
      stopReason: "error",
      message: CLOCK_MESSAGE,
      applied: [],
    });
    expect(vatRows(id).some(isHmrc)).toBe(false);
    expect(checksum()).toBe(before);
  });
});

describe("§28 partial or malformed data", () => {
  it("one obligation missing `due`: snapshot rejected, deadlines unchanged, issue raised", async () => {
    const { due: _gone, ...noDue } = Q3;
    let broken = false;
    const id = await vatClient({
      vrn: VRN(1),
      hmrc: (ask) =>
        broken && ask.endpoint === "obligations" && ask.query.status === "O"
          ? { status: 200, body: { obligations: [noDue] } }
          : fine(ask),
    });
    await look({ trigger: "startup" });
    const before = checksum();
    broken = true;
    clock += 86_400_000;
    const r = await look({ trigger: "daily" });
    expect(r.outcome).toBe("completed");
    expect(snapshots()).toMatchObject({ rejected: 1 });
    expect(checksum()).toBe(before);
    expect(openIssues(id)).toContain(
      rejectedIssueKey(id, "/organisations/vat/{vrn}/obligations"),
    );
    expect(
      p.db
        .prepare(
          "SELECT kind, severity FROM data_issues WHERE client_id = ? AND kind = ?",
        )
        .all(id, REJECTED_KIND),
    ).toEqual([{ kind: REJECTED_KIND, severity: "warning" }]);
  });
});

describe("§28 HMRC is slow to show a filing", () => {
  it.each([
    [
      "before an ordinary weekend",
      "2026-10-27",
      "2026-11-06",
      ["2026-11-07", "2026-11-08", "2026-11-09", "2026-11-10"],
      "2026-11-11",
      Q3,
    ],
    [
      "before a bank-holiday Monday",
      "2026-08-20",
      "2026-08-28",
      ["2026-08-29", "2026-08-30", "2026-08-31", "2026-09-01", "2026-09-02"],
      "2026-09-03",
      { ...Q2, status: "O" as const, received: undefined },
    ],
  ])(
    "filed Friday 18:30 %s: no issue through the grace, an issue the day after, and the filed row is never reopened",
    async (_what, start, friday, quiet, raised, open) => {
      setClock(`${start}T10:00:00Z`);
      const id = await vatClient({ vrn: VRN(1), hmrc: holding([open]) });
      await look({ trigger: "startup" });
      const row = vatRows(id).find((d) => d.period_end === open.end)!;
      expect(row.status).toBe("open");
      setClock(`${friday}T17:30:00Z`);
      await p.ok("staff", "deadlines.markFiled", {
        id: row.id,
        doneOn: friday,
      });
      const stillOpen = (): boolean =>
        openIssues(id).some((k) => k.includes(":hmrc_still_open:"));
      for (const day of [...quiet, raised]) {
        setClock(`${day}T10:00:00Z`);
        await look({ trigger: "daily" });
        expect(stillOpen(), day).toBe(day === raised);
        expect(pastFilingGrace("vat_return", friday, day), day).toBe(
          day === raised,
        );
        expect(vatRows(id).find((d) => d.id === row.id)).toMatchObject({
          status: "filed",
          done_on: friday,
        });
      }
    },
  );
});

describe("§28 a submission’s outcome is unknown", () => {
  const KEY = "26C3";
  let mode: "timeout-after-accept" | "accept";
  let fulfilled: boolean;
  let clientId: number;
  let obligationId: number;
  let documentsRoot: string;
  let ctx: ReauthContext;
  const posts = (): typeof seen => seen.filter((s) => s.method === "POST");
  const states = (): string[] =>
    (
      p.db.prepare("SELECT state FROM vat_returns ORDER BY id").all() as Array<{
        state: string;
      }>
    ).map((r) => r.state);
  const vatDeps = (db: Db = p.db): VatReturnDeps => ({
    db,
    hmrc: hmrcClient(),
    environment: "sandbox",
    now,
    documentsRoot,
  });
  const input = (): SubmitVatReturnInput => ({
    connectionId,
    clientId,
    obligationId,
    boxes: {
      box1: 125_000,
      box2: 0,
      box3: 125_000,
      box4: 50_000,
      box5: 75_000,
      box6: 600_000,
      box7: 250_000,
      box8: 0,
      box9: 0,
    },
    approval: { approvedOn: "2026-10-26", method: "Email" },
    declaration: { confirmed: true, version: VAT_AGENT_DECLARATION_VERSION },
  });

  beforeEach(async () => {
    mode = "timeout-after-accept";
    fulfilled = false;
    clientId = await vatClient({
      vrn: VRN(1),
      hmrc: ({ endpoint, method }) => {
        if (method === "POST") {
          fulfilled = true;
          if (mode === "timeout-after-accept") {
            const e = new Error("The operation timed out.");
            e.name = "TimeoutError";
            throw e;
          }
          return {
            status: 201,
            body: {
              processingDate: "2026-10-27T10:00:05.000Z",
              formBundleNumber: "256660290587",
              paymentIndicator: "BANK",
              chargeRefNumber: "aCxFaNx0FZsCvyWF",
            },
          };
        }
        if (endpoint === "obligations")
          return {
            status: 200,
            body: {
              obligations: [
                {
                  ...Q3,
                  periodKey: KEY,
                  status: fulfilled ? "F" : "O",
                  ...(fulfilled ? { received: "2026-10-27" } : {}),
                },
              ],
            },
          };
        if (endpoint === "return" && fulfilled)
          return {
            status: 200,
            body: {
              periodKey: KEY,
              vatDueSales: 1250,
              vatDueAcquisitions: 0,
              totalVatDue: 1250,
              vatReclaimedCurrPeriod: 500,
              netVatDue: 750,
              totalValueSalesExVAT: 6000,
              totalValuePurchasesExVAT: 2500,
              totalValueGoodsSuppliedExVAT: 0,
              totalAcquisitionsExVAT: 0,
            },
          };
        return NOTHING_HELD;
      },
    });
    obligationId = Number(
      p.db
        .prepare(
          "INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, period_key) VALUES ('sandbox', ?, ?, ?, ?, 'open', ?)",
        )
        .run(clientId, Q3.start, Q3.end, Q3.due, KEY).lastInsertRowid,
    );
    documentsRoot = mkdtempSync(join(tmpdir(), "aeterna-faults-"));
    ctx = { session: { id: "session-1" }, now };
    grantReauth("session-1", now());
  });
  afterEach(() => {
    clearAllReauth();
    rmSync(documentsRoot, { recursive: true, force: true });
  });

  it('the POST times out after HMRC "accepted": no second POST; the dialog refuses a resubmission; the next read shows fulfilled', async () => {
    const r = await submitVatReturn(vatDeps(), manager, ctx, input());
    expect(r.state).toBe("unknown");
    expect(posts()).toHaveLength(1);
    const again = await submitVatReturn(vatDeps(), partner, ctx, input()).catch(
      (x: unknown) => x,
    );
    expect(again).toMatchObject({ code: "conflict", message: BLOCKED_MESSAGE });
    expect(posts()).toHaveLength(1);
    const check = await checkUnsettledReturns(vatDeps(), manager, {
      connectionId,
      obligationId,
    });
    expect(check.hmrcStatus).toBe("fulfilled");
    expect(states()).toEqual(["accepted"]);
    expect(posts()).toHaveLength(1);
  });

  it("a crash between the 201 and the local write leaves it unknown, never a silent loss", async () => {
    mode = "accept";
    const crashing = new Proxy(p.db, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (
              posts().length > 0 &&
              sql.includes("UPDATE vat_returns SET state = @state")
            )
              throw new Error("The app stopped.");
            return target.prepare(sql);
          };
        }
        const v = (target as unknown as Record<PropertyKey, unknown>)[prop];
        return typeof v === "function"
          ? (v as (...a: unknown[]) => unknown).bind(target)
          : v;
      },
    }) as Db;
    await expect(
      submitVatReturn(vatDeps(crashing), manager, ctx, input()),
    ).rejects.toThrow("The app stopped.");
    expect(states()).toEqual(["sending"]);
    expect(markSendingReturnsUnknown(p.db, now())).toBe(1);
    expect(states()).toEqual(["unknown"]);
    expect(
      await submitVatReturn(vatDeps(), manager, ctx, input()).catch(
        (x: unknown) => (x as Error).message,
      ),
    ).toBe(BLOCKED_MESSAGE);
    expect(posts()).toHaveLength(1);
  });
});

describe("§28 two PCs sync one database (Part B’s shared folder)", () => {
  let dir: string;
  let first: Db;
  let second: Db;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "aeterna-faults-two-"));
    const file = join(dir, "practice.db");
    first = openDatabase({ file, key: TEST_DB_KEY }).db;
    migrate(first, MIGRATIONS);
    second = openDatabase({ file, key: TEST_DB_KEY }).db;
    connectionId = saveConnection(first, {
      environment: "sandbox",
      arn: "XARN1234567",
      scopes: ["read:vat"],
      refreshToken: "rt-0",
      grantedAt: now(),
      connectedBy: aPerson(first),
    }).id;
    for (let k = 1; k <= 2; k++) {
      const id = addClient(first, { code: `V00${k}` });
      first
        .prepare("UPDATE clients SET vat_number = ? WHERE id = ?")
        .run(`GB${VRN(k)}`, id);
      first
        .prepare(
          `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?)`,
        )
        .run(id, connectionId, "a".repeat(64), now().toISOString());
      answers.set(VRN(k), fine);
    }
  });
  afterEach(() => {
    first.close();
    second.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const lookOn = (
    db: Db,
    over: Partial<SyncDeps> = {},
    tokens: UserTokenSource = realTokens(db),
  ): Promise<LookResult> =>
    runLook(
      {
        db,
        environment: "sandbox",
        fetch: hmrcSyncFetch(hmrcClient({ db, tokens })),
        now,
        sleep,
        every: () => ({ stop: () => undefined }),
        pcName: "PC-1",
        appVersion: "1.0.0",
        ...over,
      },
      { trigger: "startup" },
    );

  it("two sync instances on one file: the second refuses, and exactly one refresh is made", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let calls = 0;
    const firstFetch = hmrcSyncFetch(
      hmrcClient({ db: first, tokens: realTokens(first) }),
    );
    const a = lookOn(first, {
      fetch: async (q) => {
        if (++calls === 1) await gate;
        return firstFetch(q);
      },
    });
    await Promise.resolve();
    const b = await lookOn(second, { pcName: "PC-2" });
    expect(b).toMatchObject({
      outcome: "refused",
      runId: null,
      message: BUSY_MESSAGE,
    });
    release();
    expect((await a).outcome).toBe("completed");
    expect(tokenRequests).toBe(1);
  });

  it("the lease taken over mid-run: no refresh and no commit from the old holder", async () => {
    let checks = 0;
    let forgot = 0;
    // The lease holds for the start and the first call (one refresh), then another PC takes it over.
    const r = await lookOn(first, {
      lease: () => ++checks <= 3,
      tokens: { forget: () => void forgot++ },
    });
    expect(r.outcome).toBe("interrupted");
    expect(forgot).toBe(1);
    expect(tokenRequests).toBe(1);
    expect(seen.filter((x) => x.vrn !== null)).toHaveLength(1);
    expect(
      (
        first.prepare("SELECT count(*) AS n FROM hmrc_snapshots").get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
    expect(
      (
        first.prepare("SELECT count(*) AS n FROM vat_obligations").get() as {
          n: number;
        }
      ).n,
    ).toBe(0);
    expect(checksum(first)).toBe(checksum(second));
  });
});

describe("§28 database locked or busy", () => {
  it("a second connection holds a write lock: the client is put off, and the run continues", async () => {
    const dir = mkdtempSync(join(tmpdir(), "aeterna-faults-busy-"));
    const file = join(dir, "practice.db");
    const first = openDatabase({ file, key: TEST_DB_KEY }).db;
    migrate(first, MIGRATIONS);
    const second = openDatabase({ file, key: TEST_DB_KEY }).db;
    try {
      first.pragma("busy_timeout = 0");
      const k = saveConnection(first, {
        environment: "sandbox",
        arn: "XARN1234567",
        scopes: ["read:vat"],
        refreshToken: "rt-0",
        grantedAt: now(),
        connectedBy: aPerson(first),
      }).id;
      const ids: number[] = [];
      for (let n = 1; n <= 2; n++) {
        const id = addClient(first, { code: `B00${n}` });
        first
          .prepare("UPDATE clients SET vat_number = ? WHERE id = ?")
          .run(`GB${VRN(n)}`, id);
        first
          .prepare(
            `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?)`,
          )
          .run(id, k, "a".repeat(64), now().toISOString());
        ids.push(id);
      }
      let locked = false;
      answers.set(VRN(1), (ask) => {
        if (!locked) {
          second.exec("BEGIN IMMEDIATE");
          locked = true;
        }
        return fine(ask);
      });
      answers.set(VRN(2), (ask) => {
        if (locked) {
          second.exec("COMMIT");
          locked = false;
        }
        return fine(ask);
      });
      const r = await runLook(
        {
          db: first,
          environment: "sandbox",
          fetch: hmrcSyncFetch(hmrcClient({ db: first })),
          now,
          sleep,
          every: () => ({ stop: () => undefined }),
        },
        { trigger: "startup" },
      );
      expect(r.outcome).toBe("completed");
      expect(r.putOff).toEqual([ids[0]]);
      expect(r.applied).toEqual([ids[1]]);
    } finally {
      first.close();
      second.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("§28 rules or parser version changes", () => {
  it("a bump: only `rule` changes, counted as reversioned; the second run changes nothing; the setting is off", async () => {
    const id = await vatClient({ vrn: VRN(1), hmrc: fine });
    await look({ trigger: "startup" });
    const rows = vatRows(id);
    const audited = p.audit("deadlines.regenerate").length;
    // As if the rows had been worked out under the previous rules.
    p.db
      .prepare(
        "UPDATE deadlines SET rule = replace(rule, ?, '@2026.01') WHERE client_id = ? AND status = 'open'",
      )
      .run(`@${DEADLINE_RULES_VERSION}`, id);
    clock += 24 * 3_600_000;
    const r = await look({ trigger: "daily" });
    expect(r.totals).toMatchObject({
      moved: 0,
      added: 0,
      closed: 0,
      removed: 0,
      superseded: 0,
    });
    expect(r.totals.reversioned).toBe(
      rows.filter((d) => d.status === "open").length,
    );
    expect(vatRows(id)).toEqual(rows);
    expect(p.audit("deadlines.regenerate").slice(audited)).toEqual([]);
    expect(p.audit("deadlines.reversion").map((l) => l.client_id)).toEqual([
      null,
    ]);

    clock += 5 * 3_600_000;
    const second = await look({ trigger: "daily" });
    expect(resultOf(second.runId, id)?.outcome).toBe("unchanged");
    expect(vatRows(id)).toEqual(rows);

    // A parser bump re-parses the stored bodies without calling HMRC, and either bump returns the feed setting to off.
    const calls = seen.length;
    expect(
      reparseStored(p.db, "sandbox", { parserVersion: "vat-1.0/2" }).reparsed,
    ).toBeGreaterThan(0);
    expect(seen.length).toBe(calls);
    for (const field of ["parserVersion", "rulesVersion"] as const) {
      setSetting(p.db, "hmrc", FACT_KEYS.feedsDeadlines, "all");
      setSetting(p.db, "hmrc", KEYS.feedBasis, {
        environment: "sandbox",
        arns: ["XARN1234567"],
        parserVersion: PARSER_VERSION,
        rulesVersion: DEADLINE_RULES_VERSION,
        [field]: "older",
      });
      expect(feedsDeadlines(p.db, now())).toBe("off");
    }
  });
});

describe("§28 an HMRC API version is deprecated", () => {
  it("a fixture with the headers gives one notification, and a second call gives none", async () => {
    const headers = {
      Deprecation: "@1798761600",
      Sunset: "Fri, 31 Dec 2027 23:59:59 GMT",
      Link: '<https://developer.service.hmrc.gov.uk/api-documentation>; rel="deprecation"',
    };
    await vatClient({
      vrn: VRN(1),
      hmrc: (ask) => ({ ...fine(ask), headers }),
    });
    await look({ trigger: "startup" });
    const notes = (): unknown[] =>
      p.db
        .prepare("SELECT audience, kind FROM notifications WHERE kind = ?")
        .all(DEPRECATION_KIND);
    expect(notes()).toEqual([{ audience: "partners", kind: DEPRECATION_KIND }]);
    clock += 5 * 3_600_000;
    await look({ trigger: "daily" });
    expect(notes()).toHaveLength(1);
    expect(
      (
        p.db
          .prepare(
            "SELECT count(*) AS n FROM hmrc_api_log WHERE sunset IS NOT NULL",
          )
          .get() as { n: number }
      ).n,
    ).toBeGreaterThan(0);
  });
});

describe("§28 sandbox and production mixed up", () => {
  it("sandbox rows present, production active: facts empty; and a packaged build never takes the sandbox’s", async () => {
    const id = await vatClient({ vrn: VRN(1), hmrc: fine });
    await look({ trigger: "startup" });
    expect(
      hmrcDeadlineFacts(p.db, [id], todayInLondon(now()), {
        packaged: false,
      }).get(id)?.hmrc?.vat?.obligations.length,
    ).toBe(2);
    expect(
      hmrcDeadlineFacts(p.db, [id], todayInLondon(now()), {
        packaged: true,
      }).get(id)?.hmrc?.vat?.obligations ?? [],
    ).toEqual([]);
    setSetting(p.db, "hmrc", "environment", "production");
    expect(
      hmrcDeadlineFacts(p.db, [id], todayInLondon(now()), {
        packaged: false,
      }).get(id)?.hmrc?.vat?.obligations ?? [],
    ).toEqual([]);
  });
});

// ── Fraud prevention headers ────────────────────────────────────────────────

describe("§28 a fraud header cannot be collected", () => {
  /** A PC whose network interfaces can't be read: three headers have no value. */
  const platform: HmrcPlatform = {
    request: async () => {
      throw new Error("no network in tests");
    },
    openBrowser: async () => undefined,
    displays: async () => [
      { width: 1920, height: 1080, scalingFactor: 1, colourDepth: 24 },
    ],
    windowSize: async () => ({ width: 1256, height: 803 }),
    networkInterfaces: () => {
      throw new Error("interfaces unreadable");
    },
    utcOffsetMinutes: () => 0,
    osUser: () => "Jane Doe",
    os: () => ({
      family: "Windows_NT",
      version: "10.0.19045",
      maker: "Dell Inc.",
      model: "XPS 13",
    }),
    deviceId: () => "beec798b-b366-47fa-b1f8-92cede14a1ce",
  };
  const LOST = [
    "Gov-Client-Local-IPs",
    "Gov-Client-Local-IPs-Timestamp",
    "Gov-Client-MAC-Addresses",
  ] as const;
  const collecting =
    (agreed: readonly AgreedOmission[] = []) =>
    (i: HeaderSetInput): Promise<HeaderSet> =>
      buildHeaderSet({
        ...i,
        platform,
        licenceHash: () => "ab".repeat(32),
        appVersion: "1.0.0",
        agreedOmissions: agreed,
      });
  const post = (client: HmrcClient): Promise<unknown> =>
    client.call({
      api: "vat",
      method: "POST",
      path: "/organisations/vat/{vrn}/returns",
      params: { vrn: VRN(1) },
      body: { periodKey: "26C3" },
      connectionId,
      kind: "interactive",
      userId: staff.id,
    });
  let clientId: number;
  // A background read through the sync's own fetch, for the person who connected (P8.65g).
  const read = (client: HmrcClient): Promise<unknown> =>
    hmrcSyncFetch(client)({
      environment: "sandbox",
      connectionId,
      vrn: VRN(1),
      clientId,
      runId: 0,
      endpoint: OBLIGATIONS_PATH,
      query: { status: "O" },
      userId: partner.id,
      signal: new AbortController().signal,
    });

  beforeEach(async () => {
    clientId = await vatClient({
      vrn: VRN(1),
      hmrc: (ask) =>
        ask.method === "POST"
          ? {
              status: 201,
              body: {
                processingDate: "2026-10-27T10:00:05.000Z",
                formBundleNumber: "256660290587",
              },
            }
          : fine(ask),
    });
  });

  it("a collector throws in production: the POST is not sent and reads are held for the run", async () => {
    const client = hmrcClient({
      environment: "production",
      headerSet: collecting(),
    });
    expect(await post(client).catch((x: unknown) => x)).toMatchObject({
      outcome: "headers-blocked",
      message: HEADERS_BLOCKED_MESSAGE,
      stopsRun: false,
    });
    expect(await read(client).catch((x: unknown) => x)).toMatchObject({
      outcome: "headers-blocked",
      stopsRun: true,
    });
    expect(seen).toEqual([]);
  });

  it("in the sandbox: the header is left out and logged, and the call is made", async () => {
    const client = hmrcClient({ headerSet: collecting() });
    await read(client);
    expect(seen).toHaveLength(1);
    const logged = JSON.parse(
      (
        p.db
          .prepare(
            "SELECT omitted_headers AS o FROM hmrc_api_log ORDER BY id DESC",
          )
          .get() as { o: string }
      ).o,
    ) as string[];
    expect(logged).toEqual(expect.arrayContaining([...LOST]));
  });

  it("an omission HMRC has agreed, in production: the call is made", async () => {
    // Multi-Factor can never be read today, so a person's call needs it agreed too.
    const agreed = [...LOST, "Gov-Client-Multi-Factor" as const].map(
      (header) => ({ header, send: "omit" as const }),
    );
    const client = hmrcClient({
      environment: "production",
      headerSet: collecting(agreed),
    });
    await read(client);
    await post(client);
    expect(seen.map((s) => s.method)).toEqual(["GET", "POST"]);
  });

  it("a background look in production, nothing agreed: every call names the person who connected, none is blocked, and the log names no one", async () => {
    const readable: HmrcPlatform = {
      ...platform,
      networkInterfaces: () => ({
        Ethernet: [
          {
            address: "192.168.1.20",
            netmask: "255.255.255.0",
            family: "IPv4",
            mac: "ea:43:1a:5d:21:45",
            internal: false,
            cidr: "192.168.1.20/24",
          },
        ],
      }),
    };
    const client = hmrcClient({
      environment: "production",
      headerSet: (i) =>
        buildHeaderSet({
          ...i,
          platform: readable,
          licenceHash: () => "ab".repeat(32),
          appVersion: "1.0.0",
          agreedOmissions: [],
        }),
    });
    const r = await look({ trigger: "startup" }, {}, client);
    expect(r).toMatchObject({ outcome: "completed", applied: [clientId] });
    const reads = seen.filter((s) => s.path.startsWith("/organisations/vat/"));
    expect(reads.length).toBeGreaterThan(0);
    expect(new Set(userIdsSent)).toEqual(
      new Set([`os=Jane%20Doe&aeterna-crm=${partner.id}`]),
    );
    const logged = p.db
      .prepare(
        "SELECT DISTINCT user_id AS userId, connection_method AS method, omitted_headers AS omitted FROM hmrc_api_log",
      )
      .all();
    expect(logged).toEqual([
      { userId: null, method: "BATCH_PROCESS_DIRECT", omitted: "[]" },
    ]);
  });
});

// ── Identity ────────────────────────────────────────────────────────────────

describe("§28 a client’s VRN or NINO is corrected", () => {
  it("change the VAT number: nothing deleted, old rows flagged, no new feed until confirmed", async () => {
    const id = await vatClient({ vrn: VRN(1), hmrc: fine });
    await look({ trigger: "startup" });
    const rows = vatRows(id);
    const hmrcOpen = rows.filter((d) => isHmrc(d) && d.status === "open");
    expect(hmrcOpen.length).toBeGreaterThan(0);
    // The new number's HMRC record has another open period.
    const Q4: Obligation = {
      periodKey: "26C4",
      start: "2026-10-01",
      end: "2026-12-31",
      due: "2027-02-07",
      status: "O",
    };
    answers.set(VRN(2), holding([Q2, Q3, Q4]));
    await p.ok("partner", "clients.update", {
      id,
      values: { vatNumber: `GB ${VRN(2)}` },
    });
    p.db
      .prepare(
        "UPDATE hmrc_relationships SET identifier_fp = ? WHERE client_id = ?",
      )
      .run(vatFingerprint(VRN(2)), id);
    expect(vatRows(id).map((d) => d.id)).toEqual(
      expect.arrayContaining(rows.map((d) => d.id)),
    );
    for (const d of hmrcOpen)
      expect(
        openIssues(id).some(
          (k) =>
            k.endsWith(`:${id}:${d.id}`) &&
            k.startsWith("hmrc-identity:changed:"),
        ),
      ).toBe(true);
    clock += 5 * 3_600_000;
    await look({ trigger: "daily" });
    expect(
      vatRows(id).find((d) => d.period_end === Q4.end && isHmrc(d)),
    ).toBeUndefined();
    confirmHmrcIdentity(p.db, partner, {
      environment: "sandbox",
      clientId: id,
      now: now(),
    });
    // The next London day (a client is read at most 8 times a day).
    clock += 24 * 3_600_000;
    await look({ trigger: "daily" });
    expect(
      vatRows(id).find((d) => d.period_end === Q4.end && isHmrc(d)),
    ).toBeDefined();
  });
});

describe("§28 one VRN on two live clients", () => {
  it("two clients share a VRN: no deadlines for either; after choosing, only the filing client is fed", async () => {
    const a = await vatClient({
      vrn: VRN(1),
      hmrc: fine,
      name: "Alder Bakeries Ltd",
    });
    const b = await vatClient({
      vrn: VRN(1),
      hmrc: fine,
      name: "Alder Group Ltd",
    });
    const before = [checksum(p.db, a), checksum(p.db, b)];
    await look({ trigger: "startup" });
    expect([checksum(p.db, a), checksum(p.db, b)]).toEqual(before);
    expect(openIssues(a)).toContain(sharedIssueKey(a));
    expect(openIssues(b)).toContain(sharedIssueKey(b));
    nameVatFilingClient(p.db, partner, { clientId: a, now: now() });
    clock += 5 * 3_600_000;
    await look({ trigger: "daily" });
    expect(vatRows(a).filter(isHmrc)).toHaveLength(2);
    expect(checksum(p.db, b)).toBe(before[1]);
  });

  it("one set of calls for a VRN two clients share: both get the same accepted snapshot; after a filer is named only it is fed, and a second look is unchanged (P8.65i)", async () => {
    const a = await vatClient({
      vrn: VRN(1),
      hmrc: fine,
      name: "Alder Bakeries Ltd",
    });
    const b = await vatClient({
      vrn: VRN(1),
      hmrc: fine,
      name: "Alder Group Ltd",
    });
    const obligationCalls = (): number =>
      seen.filter((s) => s.vrn === VRN(1) && s.path.endsWith("/obligations"))
        .length;
    const accepted = (clientId: number): string[] =>
      (
        p.db
          .prepare(
            "SELECT endpoint || '|' || request_key || '|' || content_hash AS k FROM hmrc_snapshots WHERE client_id = ? AND state = 'accepted' ORDER BY endpoint, request_key",
          )
          .all(clientId) as Array<{ k: string }>
      ).map((r) => r.k);
    const calls = (runId: number | null, clientId: number): number =>
      (
        p.db
          .prepare(
            "SELECT calls FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?",
          )
          .get(runId, clientId) as { calls: number }
      ).calls;
    const first = await look({ trigger: "startup" });
    expect(obligationCalls()).toBe(2);
    const made = seen.filter((s) => s.vrn === VRN(1)).length;
    expect(accepted(a).length).toBeGreaterThan(0);
    expect(accepted(b)).toEqual(accepted(a));
    // The lowest id is read while no filer is named; the other counts none.
    expect([calls(first.runId, a), calls(first.runId, b)]).toEqual([made, 0]);
    expect(vatRows(a).filter(isHmrc)).toHaveLength(0);
    expect(vatRows(b).filter(isHmrc)).toHaveLength(0);

    nameVatFilingClient(p.db, partner, { clientId: b, now: now() });
    clock += 5 * 3_600_000;
    const before = seen.length;
    const named = await look({ trigger: "daily" });
    expect(
      seen
        .slice(before)
        .filter((s) => s.vrn === VRN(1) && s.path.endsWith("/obligations")),
    ).toHaveLength(2);
    // Read through the filer now.
    expect(calls(named.runId, b)).toBe(seen.length - before);
    expect(calls(named.runId, a)).toBe(0);
    expect(vatRows(b).filter(isHmrc)).toHaveLength(2);
    expect(vatRows(a).filter(isHmrc)).toHaveLength(0);
    expect(openIssues(a)).toContain(groupIssueKey(a));

    const sums = [checksum(p.db, a), checksum(p.db, b)];
    clock += 5 * 3_600_000;
    const again = await look({ trigger: "daily" });
    expect(resultOf(again.runId, a)?.outcome).toBe("unchanged");
    expect(resultOf(again.runId, b)?.outcome).toBe("unchanged");
    expect([checksum(p.db, a), checksum(p.db, b)]).toEqual(sums);
  });
});

describe("§28 the feed stops (switch off, environment switched, VAT service ended, authorisation lost)", () => {
  it("sync with HMRC on, switch off, run the six-hourly check: every open HMRC row is still there with the stale flag, the overdue one outside the 31-day lookback too", async () => {
    const Q1: Obligation = {
      periodKey: "26C1",
      start: "2026-01-01",
      end: "2026-03-31",
      due: "2026-05-07",
      status: "O",
    };
    const id = await vatClient({ vrn: VRN(1), hmrc: holding([Q1, Q2, Q3]) });
    await look({ trigger: "startup" });
    const open = vatRows(id).filter((d) => isHmrc(d) && d.status === "open");
    expect(open.map((d) => d.period_end)).toEqual([Q1.end, Q3.end]);
    setSetting(p.db, "hmrc", FACT_KEYS.feedsDeadlines, "off");
    clock += 6 * 3_600_000;
    regenerateAllDeadlines(p.db, {
      actor: null,
      now: now(),
      trigger: "six_hourly_check",
    });
    for (const d of open) {
      expect(vatRows(id).find((x) => x.id === d.id)).toEqual(d);
      expect(
        openIssues(id).some(
          (k) =>
            k.startsWith(`hmrc:${id}:hmrc_feed_stopped:`) &&
            k.endsWith(`:${d.id}`),
        ),
      ).toBe(true);
    }
  });
});

describe("§28 a backup is restored (its refresh token was rotated since)", () => {
  it("after a restore: needs reconnect, no error dialog, deadlines unchanged", async () => {
    const id = await vatClient({ vrn: VRN(1), hmrc: fine });
    await look({ trigger: "startup" });
    const before = checksum();
    // HMRC rotated the token several times after the backup was taken; the restored row holds an old one.
    liveRefresh = "rt-9";
    clock += 5 * 3_600_000;
    const tokens = realTokens();
    const r = await look(
      { trigger: "startup", firstLook: true },
      {},
      hmrcClient({ tokens }),
    );
    expect(r).toMatchObject({
      outcome: "stopped",
      stopReason: "needs_reconnect",
    });
    expect(tokenRequests).toBe(1);
    expect(connectionStatus()).toBe("needs_reconnect");
    expect(
      needsReconnect(
        await tokens.accessToken(connectionId).catch((x: unknown) => x),
      ),
    ).toBe(true);
    expect(checksum()).toBe(before);
    expect(vatRows(id).some(isHmrc)).toBe(true);
  });

  it("a return filed after the backup gives hmrc_receipt_missing after reconnecting", async () => {
    // HMRC's record: Q2 received before the backup was made, Q3 open until it is filed after it.
    const hmrc = { obligations: [Q2, Q3] };
    const id = await vatClient({
      vrn: VRN(1),
      hmrc: (ask) => holding(hmrc.obligations)(ask),
    });
    // Other clients whose returns are still open, so one return closed is well under the run breaker's 20%.
    for (let k = 2; k <= 6; k++) await vatClient({ vrn: VRN(k), hmrc: fine });
    await look({ trigger: "startup" });
    // The backup is made now; the database is later restored from it (restore.ts's audit entry, in the restored file).
    const made = now().toISOString();
    recordChange(
      p.db,
      partner,
      {
        action: "backup.restore",
        entity: "backup",
        summary: "Restored the backup",
        after: { backup_made: made },
      },
      now(),
    );
    const before = checksum();
    const receipts = (): Array<{ dedupe_key: string; title: string }> =>
      p.db
        .prepare(
          "SELECT dedupe_key, title FROM data_issues WHERE client_id = ? AND kind = ? AND status IN ('open', 'in_progress') ORDER BY dedupe_key",
        )
        .all(id, RECEIPT_MISSING_KIND) as Array<{
        dedupe_key: string;
        title: string;
      }>;

    // After the backup, the return for Q3 was filed and HMRC received it on 3 Nov; the refresh token was rotated since.
    setClock("2026-11-05T10:00:00Z");
    hmrc.obligations = [Q2, { ...Q3, status: "F", received: "2026-11-03" }];
    liveRefresh = "rt-9";
    const stopped = await look(
      { trigger: "startup", firstLook: true },
      {},
      hmrcClient({ tokens: realTokens() }),
    );
    expect(stopped).toMatchObject({
      outcome: "stopped",
      stopReason: "needs_reconnect",
    });
    expect(checksum()).toBe(before);
    expect(receipts()).toEqual([]);

    // Reconnecting, then the first sync: one issue, for the return received after the backup, none for Q2.
    connect("XARN1234567", liveRefresh);
    const r = await look({ trigger: "startup", firstLook: true });
    expect(r.outcome).toBe("completed");
    expect(receipts()).toEqual([
      {
        dedupe_key: receiptMissingIssueKey(id, "2026-09-30"),
        title: receiptMissingTitle("2026-09-30", "2026-11-03"),
      },
    ]);
    expect(receipts()[0].title).toBe(
      "A return for the VAT period ending 30 September 2026 was received by HMRC on 3 November 2026 but its receipt is not in this database.",
    );
    // The deadlines are HMRC's: Q3 closed as filed on the day HMRC received it, Q2 as before.
    expect(
      vatRows(id).find((d) => d.period_end === "2026-09-30"),
    ).toMatchObject({ status: "filed", done_on: "2026-11-03" });

    // The next look keeps the one issue.
    clock += 5 * 3_600_000;
    await look({ trigger: "manual_client", only: [id] });
    expect(receipts()).toHaveLength(1);
  });
});

describe("§28 a mass change", () => {
  /** Forty clients synced once, then the first `emptied` of them answering 200 with an empty obligations list. */
  const emptiedOf = async (
    emptied: number,
  ): Promise<{ ids: number[]; opened: Map<number, number[]> }> => {
    const empty = { now: false };
    const ids: number[] = [];
    for (let k = 0; k < 40; k++) {
      const gone = k < emptied;
      ids.push(
        await vatClient({
          vrn: VRN(200 + k),
          hmrc: (ask) => (gone && empty.now ? holding([])(ask) : fine(ask)),
        }),
      );
    }
    await look({ trigger: "startup" });
    const opened = new Map(ids.map((id) => [id, openHmrc(id)]));
    for (const id of ids) expect(opened.get(id)!.length).toBeGreaterThan(0);
    empty.now = true;
    clock += 86_400_000;
    return { ids, opened };
  };
  const openHmrc = (id: number): number[] =>
    vatRows(id)
      .filter((d) => d.status === "open" && d.rule.startsWith("vat.hmrc@"))
      .map((d) => d.id);
  const withdrawn = (id: number): boolean =>
    openIssues(id).some((k) =>
      k.startsWith(`hmrc:${id}:hmrc_obligation_withdrawn:`),
    );
  const heldKeys = (id: number): string[] =>
    openIssues(id).filter((k) => k.startsWith(`hmrc:${id}:held:`));
  const resultsOf = (runId: number | null): string[] =>
    (
      p.db
        .prepare(
          "SELECT outcome FROM hmrc_sync_client_results WHERE run_id = ? ORDER BY client_id",
        )
        .all(runId) as Array<{ outcome: string }>
    ).map((r) => r.outcome);

  it("30 of 40 clients return 200 with an empty obligations list: the whole look is held, nothing applied or flagged, and the six-hourly check afterwards changes nothing (P8.65k, P8.65q)", async () => {
    const { ids, opened } = await emptiedOf(30);
    const before = checksum();
    const issuesBefore = JSON.stringify(ids.map(openIssues));
    const r = await look({ trigger: "daily" });
    // The per-client breaker would hold 30 of the 40 staged clients, over 20% of them: the run breaker holds the look, though 30 held steps are under 20% of the open VAT rows.
    expect(r.outcome).toBe("held");
    expect(r.applied).toEqual([]);
    expect(resultsOf(r.runId)).toEqual(ids.map(() => "held"));
    const heldSteps = ids.slice(0, 30).reduce((n, id) => n + opened.get(id)!.length, 0);
    expect(r.totals).toMatchObject({
      removed: 0,
      closed: 0,
      superseded: 0,
      moved: 0,
      added: 0,
      flagged: 0,
      held: heldSteps,
    });
    // Every answer the look staged waits, held; nothing is applied, flagged or raised.
    expect(snapshots().pending).toBeUndefined();
    expect(snapshots().held).toBeGreaterThanOrEqual(30);
    expect(checksum()).toBe(before);
    expect(JSON.stringify(ids.map(openIssues))).toBe(issuesBefore);
    expect(ids.filter(withdrawn)).toEqual([]);
    expect(ids.filter((id) => heldKeys(id).length > 0)).toEqual([]);
    regenerateAllDeadlines(p.db, {
      actor: null,
      now: now(),
      trigger: "six_hourly_check",
    });
    expect(checksum()).toBe(before);
    expect(ids.filter(withdrawn)).toEqual([]);
  });

  it("a partner accepting the held mass change applies it as any held run: each row HMRC stopped listing stays open and is flagged, none is not needed or deleted, and a second look changes nothing (P8.65q, OD-80)", async () => {
    const { ids, opened } = await emptiedOf(30);
    const r = await look({ trigger: "daily" });
    expect(r.outcome).toBe("held");
    const [a] = ids;
    const rowsBefore = vatRows(a);
    const othersBefore = JSON.stringify(ids.slice(1).map((id) => checksum(p.db, id)));
    const heldOf = (id: number): number =>
      (
        p.db
          .prepare(
            "SELECT count(*) AS n FROM hmrc_snapshots WHERE client_id = ? AND state = 'held'",
          )
          .get(id) as { n: number }
      ).n;
    const waiting = heldOf(a);
    expect(waiting).toBeGreaterThan(0);
    grantReauth("session-1", now());
    const ctx: ReauthContext = { session: { id: "session-1" }, now };
    try {
      expect(acceptHeld(p.db, partner, ctx, { clientId: a, now: now() })).toMatchObject({
        snapshots: waiting,
      });
      expect(heldOf(a)).toBe(0);
      expect(p.audit("hmrc.acceptHeld")).toEqual([
        expect.objectContaining({ client_id: a }),
      ]);
      // The other clients' answers still wait for a partner.
      expect(heldOf(ids[1])).toBeGreaterThan(0);
    } finally {
      clearAllReauth();
    }
    // Each row HMRC stopped listing is still there, open, HMRC's and due when it was: none is not needed, none deleted (OD-80 (a), 07 §27.4).
    const gone = opened.get(a)!;
    const rows = vatRows(a);
    expect(rows.map((d) => d.id)).toEqual(rowsBefore.map((d) => d.id));
    for (const id of gone)
      expect(rows.find((d) => d.id === id)).toEqual(
        rowsBefore.find((d) => d.id === id),
      );
    expect(rows.filter((d) => d.status === "not_needed")).toEqual([]);
    expect(
      p.db
        .prepare(
          "SELECT id FROM deadlines WHERE client_id = ? AND (status = 'not_needed' OR not_needed_reason IS NOT NULL OR rule LIKE 'retired:%')",
        )
        .all(a),
    ).toEqual([]);
    // Each is flagged for a person to check, in the accepting run itself, and none waits for a partner any more.
    const flags = (): string[] =>
      openIssues(a).filter((k) =>
        k.startsWith(`hmrc:${a}:hmrc_obligation_withdrawn:`),
      );
    expect(flags()).toEqual(
      gone.map((d) => `hmrc:${a}:hmrc_obligation_withdrawn:${d}`).sort(),
    );
    expect(heldKeys(a)).toEqual([]);
    // The other clients are as they were: nothing applied or flagged for them.
    expect(JSON.stringify(ids.slice(1).map((id) => checksum(p.db, id)))).toBe(othersBefore);
    expect(ids.slice(1).filter(withdrawn)).toEqual([]);
    // A second look at the client, HMRC's list still empty, and the six-hourly check change nothing: the rows are not held or flagged again.
    const before = checksum();
    const issuesBefore = JSON.stringify(ids.map(openIssues));
    clock += 3_600_000;
    const second = await look({ trigger: "manual_client", only: [a] });
    expect(second.outcome).toBe("completed");
    expect(second.totals).toMatchObject({ held: 0 });
    expect(resultOf(second.runId, a)?.outcome).toBe("unchanged");
    regenerateAllDeadlines(p.db, {
      actor: null,
      now: now(),
      trigger: "six_hourly_check",
    });
    expect(checksum()).toBe(before);
    expect(JSON.stringify(ids.map(openIssues))).toBe(issuesBefore);
    expect(flags()).toHaveLength(gone.length);
  });

  it("one client of 40 with an empty obligations list is held on its own, and the look completes (P8.65k, P8.65q)", async () => {
    const { ids, opened } = await emptiedOf(1);
    const before = checksum();
    const r = await look({ trigger: "daily" });
    expect(r.outcome).toBe("completed");
    const [gone] = ids;
    expect(r.totals).toMatchObject({ flagged: 0, held: opened.get(gone)!.length });
    expect(heldKeys(gone)).toEqual(
      opened.get(gone)!.map((d) => `hmrc:${gone}:held:${d}`).sort(),
    );
    for (const id of ids.slice(1)) expect(heldKeys(id)).toEqual([]);
    // The held client's result is `held`, no other is, and the run is `completed` (P8.65v).
    const outcomes = resultsOf(r.runId);
    expect(outcomes[ids.indexOf(gone)]).toBe("held");
    expect(outcomes.filter((o) => o === "held")).toHaveLength(1);
    expect(getRun(p.db, r.runId!)).toMatchObject({ outcome: "completed" });
    expect(ids.filter(withdrawn)).toEqual([]);
    expect(checksum()).toBe(before);
    expect(snapshots().pending).toBeUndefined();
  });

  it("a due date moved 30 days later on every client: held", async () => {
    const later = { now: false };
    const ids: number[] = [];
    for (let k = 0; k < 5; k++)
      ids.push(
        await vatClient({
          vrn: VRN(300 + k),
          hmrc: (ask) =>
            later.now
              ? holding([Q2, { ...Q3, due: "2026-12-07" }])(ask)
              : fine(ask),
        }),
      );
    await look({ trigger: "startup" });
    later.now = true;
    clock += 86_400_000;
    const before = checksum();
    const r = await look({ trigger: "daily" });
    // Each client's move is held by its own breaker, and together they hold the whole look: nothing changes for anyone.
    expect(r).toMatchObject({ outcome: "held", held: ids, applied: [] });
    expect(r.totals).toMatchObject({ held: 5, moved: 0 });
    expect(snapshots()).toMatchObject({ held: 10 });
    for (const id of ids)
      expect(vatRows(id).find((d) => d.period_end === Q3.end)?.due_date).toBe(
        Q3.due,
      );
    expect(checksum()).toBe(before);
  });
});

describe("§28 the workbook is imported again after a sync", () => {
  const SRC = { sheet: "Clients", row: 2, id: "C0001" };
  const META = {
    adapter: { id: "t", version: "1" },
    file: { name: "t.xlsx", sha256: "f".repeat(64), size: 1 },
    today: "2026-10-27",
  };
  const intents: RowIntent[] = [
    {
      table: "clients",
      key: "C0001",
      source: SRC,
      match: [],
      policy: "sync",
      values: {
        legacy_ref: "C0001",
        name: "Acme Ltd",
        type: "company",
        status: "active",
        vat_number: `GB${VRN(1)}`,
        vat_stagger: "1",
        year_end_month: 3,
        year_end_day: 31,
      },
    },
    {
      table: "client_services",
      key: "C0001:svc:vat",
      source: SRC,
      match: ["client_id", "service"],
      policy: "sync",
      values: {
        client_id: { $client: "C0001" },
        service: "vat",
        frequency: "quarterly",
        active: 1,
      },
    },
    {
      table: "deadlines",
      key: "C0001:vat:2026-09-30",
      source: { sheet: "VAT", row: 2, id: "C0001" },
      match: ["client_id", "kind", "period_end", "source"],
      policy: "sync",
      values: {
        client_id: { $client: "C0001" },
        kind: "vat_return",
        period_end: Q3.end,
        period_start: Q3.start,
        source: "",
        due_date: Q3.due,
        basis: "From the workbook",
        rule: "workbook",
        origin: "imported",
        status: "open",
      },
    },
  ];
  const commit = (): { batchId: number } =>
    commitImport(
      p.db,
      partner,
      "master-workbook",
      intents,
      planImport(p.db, "master-workbook", intents).fingerprint,
      META,
      now(),
    );

  it("import, sync, import: one live row per period; undo refused with the reason", async () => {
    const batch = commit();
    const id = (
      p.db
        .prepare(`SELECT id FROM clients WHERE legacy_ref = 'C0001'`)
        .get() as { id: number }
    ).id;
    const at = now().toISOString();
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`,
      )
      .run(id, connectionId, vatFingerprint(VRN(1)), at, at, at);
    confirmHmrcIdentity(p.db, partner, {
      environment: "sandbox",
      clientId: id,
      now: now(),
    });
    answers.set(VRN(1), holding([Q2, { ...Q3, due: "2026-11-09" }]));
    await look({ trigger: "startup" });
    const live = (): Row[] =>
      vatRows(id).filter((d) => d.period_end === Q3.end && d.status === "open");
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({
      rule: expect.stringMatching(/^vat\.hmrc@/),
      due_date: "2026-11-09",
    });

    // HMRC has changed the imported row, so the import can no longer be undone.
    let error: unknown;
    try {
      undoImport(p.db, partner, batch.batchId, now());
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(UndoBlockedError);
    expect((error as UndoBlockedError).problems.join(" ")).toMatch(/deadline/i);
    expect(live()).toHaveLength(1);

    clock += 60_000;
    commit();
    expect(live()).toHaveLength(1);
    expect(live()[0].due_date).toBe("2026-11-09");
  });

  it("the undo refusal names HMRC as the change", async () => {
    const batch = commit();
    const id = (
      p.db
        .prepare(`SELECT id FROM clients WHERE legacy_ref = 'C0001'`)
        .get() as { id: number }
    ).id;
    const at = now().toISOString();
    p.db
      .prepare(
        `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, created_at, updated_at) VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, 'ok', ?, ?, ?)`,
      )
      .run(id, connectionId, vatFingerprint(VRN(1)), at, at, at);
    confirmHmrcIdentity(p.db, partner, {
      environment: "sandbox",
      clientId: id,
      now: now(),
    });
    answers.set(VRN(1), holding([Q2, { ...Q3, due: "2026-11-09" }]));
    await look({ trigger: "startup" });
    const before = vatRows(id);

    let error: unknown;
    try {
      undoImport(p.db, partner, batch.batchId, now());
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(UndoBlockedError);
    const problems = (error as UndoBlockedError).problems;
    expect(problems).toContainEqual(
      expect.stringMatching(
        /^deadlines row C0001:vat:2026-09-30 was changed by HMRC's record after the import \(.*\)$/,
      ),
    );
    // The refusal changes nothing.
    expect(vatRows(id)).toEqual(before);
    expect(
      p.db
        .prepare(`SELECT status FROM import_batches WHERE id = ?`)
        .get(batch.batchId),
    ).toEqual({ status: "committed" });
  });
});

describe("§28 licence read-only", () => {
  it("read-only before a look: no call", async () => {
    await vatClient({ vrn: VRN(1), hmrc: fine });
    const r = await look({ trigger: "startup" }, { readOnly: () => true });
    expect(r).toMatchObject({
      outcome: "refused",
      runId: null,
      message: READ_ONLY_MESSAGE,
    });
    expect(seen).toEqual([]);
  });

  it("read-only mid-look: the rotated token is saved, the API-log row written, and no snapshot or deadline changes", async () => {
    await vatClient({ vrn: VRN(1), hmrc: fine });
    await vatClient({ vrn: VRN(2), hmrc: fine });
    const before = checksum();
    let readOnly = false;
    const tokens = realTokens();
    const flipping: UserTokenSource = {
      accessToken: async (id) => {
        const t = await tokens.accessToken(id);
        readOnly = true;
        return t;
      },
      forget: (id) => tokens.forget(id),
    };
    const r = await look(
      { trigger: "startup" },
      { readOnly: () => readOnly },
      hmrcClient({ tokens: flipping }),
    );
    expect(r).toMatchObject({ outcome: "stopped", stopReason: "read_only" });
    expect(tokenRequests).toBe(1);
    expect(readRefreshState(p.db, connectionId)?.refreshToken).toBe("rt-1");
    expect(
      p.db.prepare("SELECT count(*) AS n FROM hmrc_api_log").get(),
    ).toEqual({ n: 1 });
    expect(snapshots()).toEqual({});
    expect(checksum()).toBe(before);
  });
});

// ── Signing in ──────────────────────────────────────────────────────────────

describe("§28 the loopback port is in use, or a firewall blocks it", () => {
  const held: Server[] = [];
  afterEach(async () => {
    for (const s of held.splice(0))
      await new Promise<void>((r) => s.close(() => r()));
  });
  const hold = (port: number): Promise<void> =>
    new Promise((resolve, reject) => {
      const s = createServer();
      s.once("error", reject);
      s.listen({ port, host: "127.0.0.1", exclusive: true }, () => {
        held.push(s);
        resolve();
      });
    });
  const freePort = async (): Promise<number> => {
    for (;;) {
      const s = createServer();
      const port = await new Promise<number>((resolve) =>
        s.listen(0, "127.0.0.1", () =>
          resolve((s.address() as { port: number }).port),
        ),
      );
      await new Promise<void>((r) => s.close(() => r()));
      const v6 = createServer();
      const ok = await new Promise<boolean>((resolve) => {
        v6.once("error", (e: NodeJS.ErrnoException) =>
          resolve(e.code !== "EADDRINUSE"),
        );
        v6.listen(port, "::1", () => v6.close(() => resolve(true)));
      });
      if (ok) return port;
    }
  };
  const uri = (port: number): string =>
    `http://localhost:${port}${CALLBACK_PATH}`;

  it("port held by a test server: the next port is tried; none free: the message", async () => {
    const [a, b] = [await freePort(), await freePort()];
    await hold(a);
    const lb = await openHmrcLoopback({
      state: "state-made-up",
      redirectUris: [uri(a), uri(b)],
    });
    expect(lb.port).toBe(b);
    lb.close();
    await lb.code.catch(() => undefined);
    await hold(b);
    const e = await openHmrcLoopback({
      state: "state-made-up",
      redirectUris: [uri(a), uri(b)],
    }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HmrcSignInError);
    expect(e).toMatchObject({ kind: "port-busy", message: portBusyMessage(a) });
  });

  it("no callback within the wait: a timeout that says what to check", async () => {
    const lb = await openHmrcLoopback({
      state: "state-made-up",
      redirectUris: [uri(await freePort())],
      timeoutMs: 20,
    });
    const e = await lb.code.catch((x: unknown) => x);
    expect(e).toMatchObject({
      kind: "timed-out",
      message: expect.stringContaining("firewall"),
    });
  });
});

describe("§28 HMRC’s sign-in is cancelled or refused (error=access_denied)", () => {
  it('callback with error=access_denied: "HMRC sign-in was cancelled", no token request, no connection row', async () => {
    const db = p.db;
    db.prepare("DELETE FROM hmrc_connections").run();
    const port = await new Promise<number>((resolve) => {
      const s = createServer();
      s.listen(0, "127.0.0.1", () => {
        const n = (s.address() as { port: number }).port;
        s.close(() => resolve(n));
      });
    });
    const profile = {
      ...profileFor("sandbox"),
      redirectUris: [`http://localhost:${port}${CALLBACK_PATH}`],
    };
    const browse = async (url: string): Promise<void> => {
      const state = new URL(url).searchParams.get("state")!;
      await new Promise<void>((resolve, reject) => {
        const req = httpRequest(
          {
            host: "127.0.0.1",
            port,
            path: `${CALLBACK_PATH}?error=access_denied&state=${encodeURIComponent(state)}`,
            agent: false,
          },
          (res) => {
            res.resume();
            res.on("end", () => resolve());
          },
        );
        req.on("error", reject);
        req.end();
      });
    };
    const e = await signInToHmrc({
      environment: "sandbox",
      ...CREDS,
      profile,
      request: transport,
      openBrowser: browse,
      now,
    }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HmrcSignInError);
    expect(e).toMatchObject({ kind: "cancelled", message: CANCELLED_MESSAGE });
    expect(tokenRequests).toBe(0);
    expect(
      db.prepare("SELECT count(*) AS n FROM hmrc_connections").get(),
    ).toEqual({ n: 0 });
  });
});

describe("§28 the wrong agent services account for a client (agencies with several sign-ins)", () => {
  let second: number;
  let clientId: number;
  const deps = (): RelationshipDeps => ({
    db: p.db,
    hmrc: hmrcClient(),
    environment: "sandbox",
    now,
  });
  const facts = {
    service: "MTD-VAT" as const,
    vrn: VRN(1),
    vatRegistrationDate: "2007-05-18",
  };
  beforeEach(() => {
    second = connect("YARN7654321");
    clientId = addClient(p.db, { code: "W001" });
  });

  it("two connections, client on the second: the first gives 401 for that client, the probe succeeds, the connection stays connected and the second is used", async () => {
    answers.set(VRN(1), () => ({ status: 204 }));
    const relationshipAnswer: Hmrc = (ask) =>
      ask.connectionId === connectionId
        ? err(401, "INVALID_CREDENTIALS")
        : { status: 204 };
    // The Agent Authorisation API is keyed by ARN; the fake answers by the connection named in the token.
    const agentTransport: HmrcRequest = async (url, init) => {
      const auth = (init.headers as Record<string, string>).Authorization ?? "";
      const c = Number(/c(\d+)$/.exec(auth)?.[1] ?? 0);
      if (new URL(url).pathname === "/hello/user") return json(probe);
      seen.push({
        vrn: null,
        path: new URL(url).pathname,
        status: null,
        at: clock,
        method: init.method,
      });
      return json(
        relationshipAnswer({
          endpoint: "relationship",
          query: {},
          connectionId: c,
          method: init.method,
        }),
      );
    };
    const client = new HmrcClient({
      db: p.db,
      environment: "sandbox",
      userTokens: fixedTokens,
      applicationTokens: {
        get: async () => ({ accessToken: "app" }),
        forget: () => undefined,
      },
      limiter: noLimit,
      headerSet,
      request: agentTransport,
      now,
      sleep,
    });
    const r = await checkAuthorisation(
      { ...deps(), hmrc: client },
      { clientId, facts },
    );
    expect(r).toMatchObject({ state: "ok", connectionId: second });
    expect(connectionStatus(connectionId)).toBe("connected");
    // The sync takes the client under the connection that is authorised.
    p.db
      .prepare("UPDATE clients SET vat_number = ? WHERE id = ?")
      .run(`GB${VRN(1)}`, clientId);
    expect(
      dueClients(p.db, "sandbox", now()).find((d) => d.clientId === clientId),
    ).toMatchObject({ connectionId: second });
  });

  it('403 under the first and 200 under the second: not "authorisation lost"', async () => {
    const agentTransport: HmrcRequest = async (_url, init) => {
      const auth = (init.headers as Record<string, string>).Authorization ?? "";
      const c = Number(/c(\d+)$/.exec(auth)?.[1] ?? 0);
      return json(
        c === connectionId
          ? err(403, "CLIENT_OR_AGENT_NOT_AUTHORISED")
          : { status: 204 },
      );
    };
    const client = new HmrcClient({
      db: p.db,
      environment: "sandbox",
      userTokens: fixedTokens,
      applicationTokens: {
        get: async () => ({ accessToken: "app" }),
        forget: () => undefined,
      },
      limiter: noLimit,
      headerSet,
      request: agentTransport,
      now,
      sleep,
    });
    const r = await checkAuthorisation(
      { ...deps(), hmrc: client },
      { clientId, facts },
    );
    expect(r).toMatchObject({ state: "ok", connectionId: second });
    expect(
      p.db
        .prepare(
          `SELECT connection_id, state FROM hmrc_relationships ORDER BY connection_id`,
        )
        .all(),
    ).toEqual([
      { connection_id: connectionId, state: "unknown" },
      { connection_id: second, state: "ok" },
    ]);
    expect(
      p.db
        .prepare(
          `SELECT count(*) AS n FROM notifications WHERE kind = 'hmrc.authorisationChanged'`,
        )
        .get(),
    ).toEqual({ n: 0 });
  });
});

// ── The deadline rows (OD-46) ───────────────────────────────────────────────

describe("§28 the deadline rows", () => {
  const ALDER = {
    yearEnd: { month: 3, day: 31 },
    incorporationDate: "2014-06-02",
    companyNumber: "01234567",
    vatStagger: "1",
    assignedToId: staff.id,
  };

  it.todo(
    "a year end changed from 31 Mar to 31 Dec: the ended period’s CT rows keep their ids, and there is no period ending 31 Dec 2025 (P7.26, P7.26a)",
  );

  it("a changed basis never deletes a row a person worked on: service removed and restored gives the same id, note kept", async () => {
    const id = await p.client("Alder Bakeries Ltd", ALDER, ["vat"]);
    const row = vatRows(id)[0];
    p.db
      .prepare("UPDATE deadlines SET note = ? WHERE id = ?")
      .run("Waiting for the bank statements", row.id);
    const services = await p.ok("partner", "clients.services", {
      clientId: id,
    });
    await p.ok("partner", "clients.removeService", {
      id: services.find((s) => s.service === "vat")!.id,
    });
    expect(
      p.db
        .prepare("SELECT status, rule FROM deadlines WHERE id = ?")
        .get(row.id),
    ).toEqual({ status: "not_needed", rule: `retired:${row.rule}` });
    await p.ok("partner", "clients.saveService", {
      clientId: id,
      values: { service: "vat", frequency: "quarterly" },
    });
    expect(
      p.db
        .prepare("SELECT status, note FROM deadlines WHERE id = ?")
        .get(row.id),
    ).toEqual({ status: "open", note: "Waiting for the bank statements" });
  });

  it.todo(
    "reopen an orphan, run regenerateAllDeadlines: the row is still present (P7.24)",
  );

  it("next year’s row filed instead of this year’s: marking the 2027-03-31 accounts filed on 2026-10-31 is refused", async () => {
    setClock("2026-10-31T10:00:00Z");
    const id = await p.client("Alder Bakeries Ltd", ALDER, ["accounts"]);
    const next = p
      .deadlines(id)
      .find((r) => r.kind === "accounts" && r.period_end === "2027-03-31")!;
    expect(
      await p.refused("staff", "deadlines.markFiled", {
        id: next.id,
        doneOn: "2026-10-31",
      }),
    ).toEqual({
      code: "conflict",
      message: "This period ends on 31 Mar 2027; it can’t be filed yet.",
    });
  });

  it("filing leaves a next deadline: an early CT payment’s successor exists before commit, and accounts to 31 Mar 2024 filed on 31 Oct 2026 put the 2025 accounts on the list, live and overdue", async () => {
    const cedar = await p.client(
      "Cedar Consulting Ltd",
      {
        yearEnd: { month: 11, day: 30 },
        incorporationDate: "2019-11-20",
        assignedToId: staff.id,
      },
      ["ct600"],
    );
    const payment = p
      .deadlines(cedar)
      .find((r) => r.kind === "ct_payment" && r.period_end === "2026-11-30")!;
    let successorInside: unknown = null;
    registerDeadlineFiledListener("faults", (db, closed) => {
      if (closed.id === payment.id)
        successorInside = db
          .prepare(
            `SELECT period_end, status FROM deadlines WHERE client_id = ? AND kind = 'ct_payment' AND period_end > ? AND status = 'open' ORDER BY period_end LIMIT 1`,
          )
          .get(cedar, "2026-11-30");
    });
    await p.ok("staff", "deadlines.markFiled", {
      id: payment.id,
      doneOn: "2026-10-27",
    });
    expect(successorInside).toEqual({
      period_end: "2027-11-30",
      status: "open",
    });

    const elm = await p.client(
      "Elm Bakers Ltd",
      { ...ALDER, companyNumber: "07222222" },
      ["accounts"],
    );
    const old = Number(
      p.db
        .prepare(
          "INSERT INTO deadlines (client_id, kind, period_end, due_date, basis, origin, assignee_id, created_at, updated_at) VALUES (?, 'accounts', '2024-03-31', '2024-12-31', 'From the workbook', 'imported', ?, ?, ?)",
        )
        .run(elm, staff.id, NOW.toISOString(), NOW.toISOString())
        .lastInsertRowid,
    );
    setClock("2026-10-31T10:00:00Z");
    await p.ok("partner", "deadlines.markFiled", {
      id: old,
      doneOn: "2026-10-31",
    });
    expect(
      p.deadlines(elm).find((r) => r.period_end === "2025-03-31"),
    ).toMatchObject({ status: "open", due_date: "2025-12-31" });
  });

  it.todo(
    "ceased with no date: the final VAT return and CT600 still listed and counted; a former client hidden (P7.41)",
  );
  it.todo(
    "stop and undo give the same (kind, period end, status) set, ids, status and lists (P7.42)",
  );
  it.todo("override, then two rechecks: the date is kept (P7.34)");

  it("a rules version bump: no per-client “moved”, one practice-wide line", async () => {
    const id = await p.client("Alder Bakeries Ltd", ALDER, ["vat", "accounts"]);
    p.db
      .prepare(
        "UPDATE deadlines SET rule = replace(rule, ?, '@2026.01') WHERE client_id = ?",
      )
      .run(`@${DEADLINE_RULES_VERSION}`, id);
    const regenerated = p.audit("deadlines.regenerate").length;
    regenerateAllDeadlines(p.db, { actor: partner, now: now() });
    expect(p.audit("deadlines.regenerate")).toHaveLength(regenerated);
    expect(p.audit("deadlines.reversion").map((l) => l.client_id)).toEqual([
      null,
    ]);
  });

  it.todo(
    "a re-import with the same key leaves the manual row unchanged (P7.53)",
  );
  it.todo(
    "a trading stop without ceased_on: next year’s accounts and confirmation statement are still made (P7.38–P7.40)",
  );

  it("a confirmation statement filed early: anniversary 15 Mar, made up on 1 Nov 2026, next due 15 Nov 2027, no row on 15 Mar 2028", async () => {
    setClock("2026-11-01T10:00:00Z");
    const birch = await p.client(
      "Birch Joinery Ltd",
      {
        incorporationDate: "2014-03-15",
        companyNumber: "07654321",
        assignedToId: staff.id,
      },
      ["confirmation_statement"],
    );
    const statement = p
      .deadlines(birch)
      .find(
        (r) =>
          r.kind === "confirmation_statement" &&
          r.status === "open" &&
          r.period_end === "2027-03-15",
      )!;
    await p.ok("staff", "deadlines.markFiled", {
      id: statement.id,
      doneOn: "2026-11-01",
      madeUpTo: "2026-11-01",
    });
    const open = p
      .deadlines(birch)
      .filter(
        (r) => r.kind === "confirmation_statement" && r.status === "open",
      );
    expect(open.map((r) => [r.period_end, r.due_date])).toContainEqual([
      "2027-11-01",
      "2027-11-15",
    ]);
    expect(p.deadlines(birch).some((r) => r.period_end === "2028-03-15")).toBe(
      false,
    );
  });
});
