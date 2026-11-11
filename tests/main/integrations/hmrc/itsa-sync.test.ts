/**
 * The Income Tax half of the HMRC sync (P8.81; 07 §27.1, §27.3, §27.4,
 * §27.5). HMRC is a fake fetch answering with fixtures in the shape of
 * Obligations 3.0, Individual Details 2.0, Business Details 2.0,
 * Individual Calculations 8.0 and Self Assessment Accounts 4.0, every
 * identifier made up; the clock and the pacing are fakes. Nothing here
 * reaches HMRC.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "../../../../src/main/db/connection";
import { setSetting } from "../../../../src/main/db/settings";
import { registerHmrcDeadlineFacts } from "../../../../src/main/integrations/hmrc";
import { OBLIGATIONS_PATH } from "../../../../src/main/integrations/hmrc/apis/vat";
import { FINGERPRINT_CONTEXT } from "../../../../src/main/integrations/hmrc/relationships";
import {
  FACT_KEYS,
  hmrcDeadlineFacts,
  ninoFingerprint,
  vatFingerprint,
} from "../../../../src/main/integrations/hmrc/sync/facts";
import { clearDeadlineFactSources } from "../../../../src/main/records/compliance";
import { clientDeadlines } from "../../../../src/main/records/compliance/deadlines";
import {
  BUSINESS_LIST_PATH,
  BUSINESS_PATH,
} from "../../../../src/main/integrations/hmrc/apis/itsa/business-details";
import { BISS_PATH } from "../../../../src/main/integrations/hmrc/apis/itsa/biss";
import { CALCULATIONS_PATH } from "../../../../src/main/integrations/hmrc/apis/itsa/calculations";
import {
  ITSA_STATUS_PATH,
  type ItsaApiClient,
} from "../../../../src/main/integrations/hmrc/apis/itsa/individual-details";
import {
  QUARTERLY_OBLIGATIONS_PATH,
  TAX_RETURN_OBLIGATIONS_PATH,
} from "../../../../src/main/integrations/hmrc/apis/itsa/obligations";
import {
  BALANCE_PATH,
  PAYMENTS_PATH as SA_PAYMENTS_PATH,
  PENALTIES_PATH as SA_PENALTIES_PATH,
} from "../../../../src/main/integrations/hmrc/apis/itsa/sa-accounts";
import { writeApiLog } from "../../../../src/main/integrations/hmrc/api-log";
import { saveConnection } from "../../../../src/main/integrations/hmrc/connections";
import { HmrcCallError } from "../../../../src/main/integrations/hmrc/http/client";
import { HmrcError } from "../../../../src/main/integrations/hmrc/http/errors";
import {
  afterFilingDue,
  afterFilingWindow,
  pastFilingGrace,
} from "../../../../src/main/integrations/hmrc/sync/schedule";
import {
  dueItsaClients,
  hmrcItsaSyncFetch,
  plannedItsaCalls,
  rejectedIssueKey,
  rejectedIssueTitle,
  runLook,
  type ItsaSyncFetch,
  type ItsaSyncRequest,
  type ItsaSyncResponse,
  type SyncDeps,
} from "../../../../src/main/integrations/hmrc/sync/service";
import {
  businessKey,
  type ItsaEndpoint,
} from "../../../../src/main/integrations/hmrc/sync/store";
import { SEALED } from "../../../../src/main/records/clients";
import {
  encryptField,
  fingerprintField,
} from "../../../../src/main/security/field-crypto";
import { actorFor, addClient, createTestDb } from "../../../helpers/db";
import { feedBasis as savedFeedBasis } from "@main/integrations/hmrc/sync/facts";
import { currentEnvironment as savedFeedEnvironment } from "@main/integrations/hmrc/settings";

const START = Date.parse("2026-11-09T10:00:00Z");
const DAY = 86_400_000;

const NINO = "TC663795B";
const SE = "XAIS12345678910";
const UKP = "XPIS12345678911";
const CALC_1 = "f2fb30e5-4ab6-4a29-b3c1-c7264259ff1c";
const CALC_2 = "717f3a7a-db8e-11e9-8a34-2a2ae2dbcce4";

const json = (v: unknown): ItsaSyncResponse => ({ body: JSON.stringify(v) });

/** HMRC's answers, one per endpoint, in the shape of the published examples. */
const FIX: Record<ItsaEndpoint, ItsaSyncResponse> = {
  [QUARTERLY_OBLIGATIONS_PATH]: json({
    obligations: [
      {
        typeOfBusiness: "self-employment",
        businessId: SE,
        obligationDetails: [
          {
            periodStartDate: "2026-04-06",
            periodEndDate: "2026-07-05",
            dueDate: "2026-08-07",
            receivedDate: "2026-08-01",
            status: "fulfilled",
          },
          {
            periodStartDate: "2026-07-06",
            periodEndDate: "2026-10-05",
            dueDate: "2026-11-07",
            status: "open",
          },
        ],
      },
      {
        typeOfBusiness: "uk-property",
        businessId: UKP,
        obligationDetails: [
          {
            periodStartDate: "2026-04-01",
            periodEndDate: "2026-06-30",
            dueDate: "2026-08-07",
            status: "Open",
          },
        ],
      },
    ],
  }),
  [TAX_RETURN_OBLIGATIONS_PATH]: json({
    obligations: [
      {
        periodStartDate: "2026-04-06",
        periodEndDate: "2027-04-05",
        dueDate: "2028-01-31",
        status: "open",
      },
    ],
  }),
  [ITSA_STATUS_PATH]: json({
    itsaStatuses: [
      {
        taxYear: "2026-27",
        itsaStatusDetails: [
          {
            submittedOn: "2026-05-01T10:19:00.303Z",
            status: "MTD Mandated",
            statusReason: "Sign up - return available",
            businessIncome2YearsPrior: 60123.45,
          },
        ],
      },
      {
        taxYear: "2027-28",
        itsaStatusDetails: [
          {
            submittedOn: "2026-10-01T09:00:00.000Z",
            status: "MTD Voluntary",
            statusReason: "Sign up - no return available",
          },
        ],
      },
    ],
  }),
  [BUSINESS_LIST_PATH]: json({
    listOfBusinesses: [
      {
        typeOfBusiness: "self-employment",
        businessId: SE,
        tradingName: "RCDTS",
      },
      { typeOfBusiness: "uk-property", businessId: UKP },
    ],
  }),
  // One business's read: answered by id in answer() below.
  [BUSINESS_PATH]: { body: "null" },
  [CALCULATIONS_PATH]: json({
    calculations: [
      {
        calculationId: CALC_1,
        calculationTimestamp: "2026-10-20T09:15:00.000Z",
        calculationType: "in-year",
        requestedBy: "customer",
        calculationOutcome: "PROCESSED",
      },
      {
        calculationId: CALC_2,
        calculationTimestamp: "2026-11-08T23:30:00.000Z",
        calculationType: "in-year",
        requestedBy: "agent",
        calculationOutcome: "PROCESSED",
      },
    ],
  }),
  [BALANCE_PATH]: json({
    balanceDetails: {
      payableAmount: 1234.56,
      payableDueDate: "2027-01-31",
      pendingChargeDueAmount: 1500,
      pendingChargeDueDate: "2027-07-31",
      totalBalance: 2734.56,
    },
    documentDetails: [
      {
        taxYear: "2026-27",
        documentId: "1457",
        documentDescription: "ITSA- POA 1",
        documentDate: "2026-12-01",
        documentDueDate: "2027-01-31",
        originalAmount: 1500,
        outstandingAmount: 1234.56,
      },
    ],
  }),
  [SA_PAYMENTS_PATH]: json({
    payments: [
      {
        paymentLot: "081203010024",
        paymentLotItem: "000001",
        paymentAmount: 2000,
        paymentMethod: "BCC",
        transactionDate: "2026-01-29",
        allocations: [],
      },
    ],
  }),
  [SA_PENALTIES_PATH]: json({
    totalisations: { LPPPostedTotal: 0, LPPEstimatedTotal: 0 },
    lateSubmissionPenalty: {
      summary: {
        activePenaltyPoints: 1,
        inactivePenaltyPoints: 0,
        regimeThreshold: 4,
        penaltyChargeAmount: 0,
      },
      details: [],
    },
  }),
  // One business's year-to-date summary: answered by id in answer() below.
  [BISS_PATH]: { body: "null" },
};

/** HMRC's year-to-date summaries, in the shape of Business Income Source Summary 3.0: a profit for the trade, nothing yet for the property. */
const SUMMARIES: Record<string, ItsaSyncResponse> = {
  [SE]: json({
    total: {
      income: 12500.5,
      expenses: 4000.25,
      additions: 100,
      deductions: 50.25,
    },
    profit: { net: 8500.25, taxable: 8550 },
    loss: { net: 0, taxable: 0 },
  }),
};

const BUSINESSES: Record<string, ItsaSyncResponse> = {
  [SE]: json({
    businessId: SE,
    typeOfBusiness: "self-employment",
    tradingName: "RCDTS",
    accountingType: "ACCRUALS",
    commencementDate: "2026-04-06",
    latencyDetails: {
      latencyEndDate: "2028-04-05",
      taxYear1: "2026-27",
      latencyIndicator1: "A",
      taxYear2: "2027-28",
      latencyIndicator2: "Q",
    },
    quarterlyTypeChoice: {
      quarterlyPeriodType: "calendar",
      taxYearOfChoice: "2026-27",
    },
  }),
  [UKP]: json({
    businessId: UKP,
    typeOfBusiness: "uk-property",
    accountingType: "CASH",
    commencementDate: "2019-01-01",
  }),
};

const MAIN_ONLY: readonly ItsaEndpoint[] = [
  CALCULATIONS_PATH,
  BALANCE_PATH,
  SA_PAYMENTS_PATH,
  SA_PENALTIES_PATH,
];

let db: Db;
let clock: number;
let connectionId: number;
let calls: ItsaSyncRequest[];
/** Answers that replace the fixtures, by endpoint. */
let override: Partial<
  Record<ItsaEndpoint, ItsaSyncResponse | (() => ItsaSyncResponse)>
>;

const now = (): Date => new Date(clock);
const sleep = async (ms: number): Promise<void> => {
  clock += ms;
};
const every = (): { stop: () => void } => ({ stop: () => undefined });

function answer(r: ItsaSyncRequest): ItsaSyncResponse {
  const o = override[r.endpoint];
  if (o !== undefined) return typeof o === "function" ? o() : o;
  if (r.endpoint === BUSINESS_PATH)
    return BUSINESSES[r.params.businessId] ?? { body: "null" };
  if (r.endpoint === BISS_PATH)
    return SUMMARIES[r.params.businessId] ?? { body: "null" };
  return FIX[r.endpoint];
}

/** HMRC as a fake: the answer, and the API log row the real client writes for each call (what tells a weekly read it was made). */
const itsaFetch: ItsaSyncFetch = async (r) => {
  calls.push(r);
  const at = now();
  clock += 200;
  const a = answer(r);
  writeApiLog(db, {
    environment: r.environment,
    requestedAt: at,
    runId: r.runId,
    connectionId: r.connectionId,
    clientId: r.clientId,
    api: "itsa",
    apiVersion: "1.0",
    method: "GET",
    pathTemplate: r.endpoint,
    status:
      a.outcome === "not_enrolled"
        ? 403
        : a.outcome === "no_obligations"
          ? 404
          : 200,
    durationMs: 200,
    attempt: 1,
    connectionMethod: "DESKTOP_APP_DIRECT",
  });
  return a;
};

function deps(over: Partial<SyncDeps> = {}): SyncDeps {
  return {
    db,
    environment: "sandbox",
    fetch: async () => {
      throw new Error("No VAT client here.");
    },
    itsaFetch,
    now,
    sleep,
    every,
    pcName: "PC-1",
    appVersion: "1.0.0",
    ...over,
  };
}

/** A sole trader with a NINO, authorised for Income Tax under the one connection. */
function addItsaClient(
  agentType: "main" | "supporting" | null,
  code = "IT001",
): { clientId: number; relationshipId: number } {
  const clientId = addClient(db, { code, type: "sole_trader" });
  db.prepare("UPDATE clients SET nino_enc = ? WHERE id = ?").run(
    encryptField(NINO, SEALED.clientNino),
    clientId,
  );
  const r = db
    .prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, agent_type, state, state_since) VALUES ('sandbox', ?, 'MTD-IT', ?, ?, ?, 'ok', ?)`,
    )
    .run(
      clientId,
      connectionId,
      "b".repeat(64),
      agentType,
      now().toISOString(),
    );
  return { clientId, relationshipId: Number(r.lastInsertRowid) };
}

const count = (table: string, clientId: number): number =>
  (
    db
      .prepare(`SELECT count(*) AS n FROM ${table} WHERE client_id = ?`)
      .get(clientId) as { n: number }
  ).n;
const stateOf = (relationshipId: number): string =>
  (
    db
      .prepare("SELECT state FROM hmrc_relationships WHERE id = ?")
      .get(relationshipId) as { state: string }
  ).state;
const endpointsCalled = (): string[] => calls.map((c) => c.endpoint);
const result = (runId: number | null, clientId: number) =>
  db
    .prepare(
      "SELECT service, outcome, calls FROM hmrc_sync_client_results WHERE run_id = ? AND client_id = ?",
    )
    .get(runId, clientId) as
    | { service: string; outcome: string; calls: number }
    | undefined;

/** Everything the Income Tax sync keeps for a client, as rows. */
function dump(clientId: number): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  for (const t of [
    "itsa_status",
    "itsa_businesses",
    "itsa_obligations",
    "itsa_calculations",
    "sa_account_snapshots",
    "sa_penalties",
    "itsa_biss",
  ]) {
    out[t] = db
      .prepare(`SELECT * FROM ${t} WHERE client_id = ? ORDER BY id`)
      .all(clientId);
  }
  out.relationships = db
    .prepare(
      "SELECT state, state_since, updated_at FROM hmrc_relationships WHERE client_id = ?",
    )
    .all(clientId);
  out.deadlines = db
    .prepare("SELECT * FROM deadlines WHERE client_id = ? ORDER BY id")
    .all(clientId);
  return out;
}

beforeEach(() => {
  clock = START;
  calls = [];
  override = {};
  db = createTestDb().db;
  connectionId = saveConnection(db, {
    environment: "sandbox",
    arn: "XARN1234567",
    scopes: ["read:self-assessment"],
    refreshToken: "rt-0",
    grantedAt: now(),
    connectedBy: 1,
  }).id;
});

describe("a main agent’s client", () => {
  it("stores the status, businesses, obligations, calculations, account and penalties over its first two days", async () => {
    const { clientId, relationshipId } = addItsaClient("main");
    const first = await runLook(deps(), { trigger: "daily" });
    expect(first.outcome).toBe("completed");
    expect(first.applied).toEqual([clientId]);
    // The day's eight calls: the quarter's updates first, each listed business read after the list; the rest wait for the next day.
    expect(endpointsCalled()).toEqual([
      QUARTERLY_OBLIGATIONS_PATH,
      TAX_RETURN_OBLIGATIONS_PATH,
      ITSA_STATUS_PATH,
      BUSINESS_LIST_PATH,
      BUSINESS_PATH,
      BUSINESS_PATH,
      SA_PENALTIES_PATH,
      BALANCE_PATH,
    ]);
    expect(calls[0]).toMatchObject({
      nino: NINO,
      params: {},
      query: { fromDate: "2026-04-06", toDate: "2027-04-05" },
    });
    expect(calls[1]).toMatchObject({ query: { taxYear: "2026-27" } });
    expect(calls[2]).toMatchObject({
      params: { taxYear: "2026-27" },
      query: { futureYears: "true", history: "false" },
    });
    expect(calls.slice(4, 6).map((c) => c.params.businessId)).toEqual([
      SE,
      UKP,
    ]);
    expect(result(first.runId, clientId)).toEqual({
      service: "MTD-IT",
      outcome: "applied",
      calls: 8,
    });

    expect(
      db
        .prepare(
          "SELECT tax_year, status, status_reason, qualifying_income_pence FROM itsa_status WHERE client_id = ? ORDER BY tax_year",
        )
        .all(clientId),
    ).toEqual([
      {
        tax_year: "2026-27",
        status: "mtd_mandated",
        status_reason: "Sign up - return available",
        qualifying_income_pence: 6012345,
      },
      {
        tax_year: "2027-28",
        status: "mtd_voluntary",
        status_reason: "Sign up - no return available",
        qualifying_income_pence: null,
      },
    ]);
    expect(
      db
        .prepare(
          "SELECT business_id, type_of_business, trading_name, accounting_type, quarterly_period_type, latency_end_date, latency_indicator_1 FROM itsa_businesses WHERE client_id = ? ORDER BY business_id",
        )
        .all(clientId),
    ).toEqual([
      {
        business_id: SE,
        type_of_business: "self_employment",
        trading_name: "RCDTS",
        accounting_type: "accruals",
        quarterly_period_type: "calendar",
        latency_end_date: "2028-04-05",
        latency_indicator_1: "annual",
      },
      {
        business_id: UKP,
        type_of_business: "uk_property",
        trading_name: null,
        accounting_type: "cash",
        quarterly_period_type: null,
        latency_end_date: null,
        latency_indicator_1: null,
      },
    ]);
    expect(
      db
        .prepare(
          "SELECT kind, tax_year, business_id, period_end, due_date, status, received_on FROM itsa_obligations WHERE client_id = ? ORDER BY kind, period_end",
        )
        .all(clientId),
    ).toEqual([
      {
        kind: "quarterly",
        tax_year: "2026-27",
        business_id: UKP,
        period_end: "2026-06-30",
        due_date: "2026-08-07",
        status: "open",
        received_on: null,
      },
      {
        kind: "quarterly",
        tax_year: "2026-27",
        business_id: SE,
        period_end: "2026-07-05",
        due_date: "2026-08-07",
        status: "fulfilled",
        received_on: "2026-08-01",
      },
      {
        kind: "quarterly",
        tax_year: "2026-27",
        business_id: SE,
        period_end: "2026-10-05",
        due_date: "2026-11-07",
        status: "open",
        received_on: null,
      },
      {
        kind: "tax_return",
        tax_year: "2026-27",
        business_id: null,
        period_end: "2027-04-05",
        due_date: "2028-01-31",
        status: "open",
        received_on: null,
      },
    ]);
    expect(
      db
        .prepare(
          "SELECT active_points, threshold FROM sa_penalties WHERE client_id = ?",
        )
        .get(clientId),
    ).toEqual({ active_points: 1, threshold: 4 });
    const balance = db
      .prepare(
        `SELECT summary, details FROM sa_account_snapshots WHERE client_id = ? AND part = 'balance_and_transactions'`,
      )
      .get(clientId) as { summary: string; details: string };
    expect(JSON.parse(balance.summary)).toMatchObject({
      payableNowPence: 123456,
      pendingPence: 150000,
      totalBalancePence: 273456,
    });
    expect(JSON.parse(balance.details)).toHaveLength(1);
    expect(count("itsa_calculations", clientId)).toBe(0);
    expect(stateOf(relationshipId)).toBe("ok");
    // Nothing the sync stores carries the NINO; a business read is kept under its digest, never its id.
    expect(JSON.stringify(dump(clientId))).not.toContain(NINO);
    const keys = (
      db
        .prepare(
          "SELECT request_key AS k FROM hmrc_snapshots WHERE client_id = ?",
        )
        .all(clientId) as Array<{ k: string }>
    ).map((r) => r.k);
    expect(keys).toContain(`business=${businessKey(SE)}`);
    expect(keys.join(" ")).not.toMatch(/\d{6}/);

    // The next day: the quarter's updates again (daily), the penalties (daily while points are above 0), then what waited,
    // and last each stored business's year-to-date summary (P8.83g).
    calls = [];
    clock = START + DAY;
    await runLook(deps(), { trigger: "daily" });
    expect(endpointsCalled()).toEqual([
      QUARTERLY_OBLIGATIONS_PATH,
      SA_PENALTIES_PATH,
      SA_PAYMENTS_PATH,
      CALCULATIONS_PATH,
      BISS_PATH,
      BISS_PATH,
    ]);
    expect(calls[3]).toMatchObject({ params: { taxYear: "2026-27" } });
    expect(
      db
        .prepare(
          "SELECT calculation_id, calculation_type, requested_by, tax_year, outcome FROM itsa_calculations WHERE client_id = ? ORDER BY calculated_at",
        )
        .all(clientId),
    ).toEqual([
      {
        calculation_id: CALC_1,
        calculation_type: "in_year",
        requested_by: "customer",
        tax_year: "2026-27",
        outcome: "processed",
      },
      {
        calculation_id: CALC_2,
        calculation_type: "in_year",
        requested_by: "agent",
        tax_year: "2026-27",
        outcome: "processed",
      },
    ]);
    const payments = db
      .prepare(
        `SELECT summary FROM sa_account_snapshots WHERE client_id = ? AND part = 'payments_and_allocations'`,
      )
      .get(clientId) as { summary: string };
    expect(JSON.parse(payments.summary)).toEqual({
      count: 1,
      totalPaidPence: 200000,
      allocatedPence: 0,
      unallocatedPence: 200000,
    });
  });

  it("changes nothing when HMRC answers the same again", async () => {
    const { clientId } = addItsaClient("main");
    await runLook(deps(), { trigger: "daily" });
    clock = START + DAY;
    await runLook(deps(), { trigger: "daily" });
    const before = dump(clientId);
    const snapshots = (
      db.prepare("SELECT count(*) AS n FROM hmrc_snapshots").get() as {
        n: number;
      }
    ).n;

    calls = [];
    clock = START + 2 * DAY;
    const again = await runLook(deps(), { trigger: "daily" });
    expect(endpointsCalled()).toEqual([
      QUARTERLY_OBLIGATIONS_PATH,
      SA_PENALTIES_PATH,
      BISS_PATH,
      BISS_PATH,
    ]);
    expect(result(again.runId, clientId)).toMatchObject({
      service: "MTD-IT",
      outcome: "unchanged",
    });
    expect(dump(clientId)).toEqual(before);
    expect(
      (
        db.prepare("SELECT count(*) AS n FROM hmrc_snapshots").get() as {
          n: number;
        }
      ).n,
    ).toBe(snapshots);
  });
});

describe("a supporting agent’s client", () => {
  it("feeds the obligations and the status, and never calls Calculations or the SA account", async () => {
    const { clientId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    clock = START + DAY;
    await runLook(deps(), { trigger: "daily" });
    clock = START + 8 * DAY;
    await runLook(deps(), { trigger: "daily" });
    expect(
      endpointsCalled().filter((e) => MAIN_ONLY.includes(e as ItsaEndpoint)),
    ).toEqual([]);
    expect(count("itsa_obligations", clientId)).toBe(4);
    expect(count("itsa_status", clientId)).toBe(2);
    expect(count("itsa_businesses", clientId)).toBe(2);
    for (const t of [
      "itsa_calculations",
      "sa_account_snapshots",
      "sa_penalties",
    ])
      expect(count(t, clientId)).toBe(0);
    expect(
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now()).map(
        (c) => c.endpoint,
      ),
    ).toEqual([QUARTERLY_OBLIGATIONS_PATH]);
  });

  it("treats an agent type HMRC has not confirmed as supporting", async () => {
    addItsaClient(null);
    await runLook(deps(), { trigger: "daily" });
    expect(
      endpointsCalled().filter((e) => MAIN_ONLY.includes(e as ItsaEndpoint)),
    ).toEqual([]);
    expect(endpointsCalled()).toContain(QUARTERLY_OBLIGATIONS_PATH);
  });
});

describe("the year-to-date summary per business (P8.83g; 07 §25.1, OD-73 (a))", () => {
  const summaries = (clientId: number) =>
    db
      .prepare(
        `SELECT environment, business_id, type_of_business, tax_year, income_pence, expenses_pence, additions_pence, deductions_pence,
           net_profit_pence, taxable_profit_pence, net_loss_pence, taxable_loss_pence, first_seen_at, last_seen_at
         FROM itsa_biss WHERE client_id = ? ORDER BY business_id`,
      )
      .all(clientId);
  const summaryCalls = (): ItsaSyncRequest[] =>
    calls.filter((c) => c.endpoint === BISS_PATH);
  const snapshotCount = (): number =>
    (
      db.prepare("SELECT count(*) AS n FROM hmrc_snapshots").get() as {
        n: number;
      }
    ).n;

  it("is stored for a supporting agent’s client, once its businesses are known, and a business with no summary stores nothing", async () => {
    const { clientId, relationshipId } = addItsaClient("supporting");
    // The first look lists the businesses; none is stored before it, so no summary is asked for yet.
    await runLook(deps(), { trigger: "daily" });
    expect(summaryCalls()).toEqual([]);
    expect(count("itsa_biss", clientId)).toBe(0);

    calls = [];
    clock = START + DAY;
    const deadlines = dump(clientId).deadlines;
    const look = await runLook(deps(), { trigger: "daily" });
    expect(look.outcome).toBe("completed");
    expect(endpointsCalled()).toEqual([
      QUARTERLY_OBLIGATIONS_PATH,
      BISS_PATH,
      BISS_PATH,
    ]);
    expect(summaryCalls().map((c) => c.params)).toEqual([
      { typeOfBusiness: "self-employment", taxYear: "2026-27", businessId: SE },
      { typeOfBusiness: "uk-property", taxYear: "2026-27", businessId: UKP },
    ]);
    expect(summaryCalls().map((c) => c.query)).toEqual([{}, {}]);
    // The trade's figures in whole pence; HMRC holds nothing for the property yet, which is no failure.
    const rows = summaries(clientId);
    expect(rows).toEqual([
      {
        environment: "sandbox",
        business_id: SE,
        type_of_business: "self_employment",
        tax_year: "2026-27",
        income_pence: 1250050,
        expenses_pence: 400025,
        additions_pence: 10000,
        deductions_pence: 5025,
        net_profit_pence: 850025,
        taxable_profit_pence: 855000,
        net_loss_pence: 0,
        taxable_loss_pence: 0,
        first_seen_at: expect.any(String),
        last_seen_at: expect.any(String),
      },
    ]);
    expect(result(look.runId, clientId)).toMatchObject({
      service: "MTD-IT",
      calls: 3,
    });
    expect(result(look.runId, clientId)?.outcome).not.toBe("failed");
    expect(stateOf(relationshipId)).toBe("ok");
    // Stored like every other endpoint: accepted snapshots under the business's digest, never its id.
    const kept = db
      .prepare(
        "SELECT request_key, state, service FROM hmrc_snapshots WHERE client_id = ? AND endpoint = ? ORDER BY id",
      )
      .all(clientId, BISS_PATH);
    expect(kept).toEqual([
      {
        request_key: `business=${businessKey(SE)}&taxYear=2026-27&type=self_employment`,
        state: "accepted",
        service: "MTD-IT",
      },
      {
        request_key: `business=${businessKey(UKP)}&taxYear=2026-27&type=uk_property`,
        state: "accepted",
        service: "MTD-IT",
      },
    ]);
    // It never changes a deadline.
    expect(dump(clientId).deadlines).toEqual(deadlines);
  });

  it("is not called twice in a London day, and an unchanged answer the next day writes nothing", async () => {
    const { clientId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    clock = START + DAY;
    await runLook(deps(), { trigger: "daily" });
    expect(summaryCalls()).toHaveLength(2);

    // Later the same day, the client made due again: the summaries are not asked for a second time.
    calls = [];
    clock = START + DAY + 5 * 3_600_000;
    await runLook(deps(), { trigger: "daily", due: [clientId] });
    expect(endpointsCalled()).toContain(QUARTERLY_OBLIGATIONS_PATH);
    expect(summaryCalls()).toEqual([]);
    expect(
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now()).map(
        (c) => c.endpoint,
      ),
    ).not.toContain(BISS_PATH);

    // The next day HMRC answers the same: asked once more, and nothing is written.
    const before = dump(clientId);
    const snapshots = snapshotCount();
    calls = [];
    clock = START + 2 * DAY;
    const again = await runLook(deps(), { trigger: "daily" });
    expect(summaryCalls()).toHaveLength(2);
    expect(result(again.runId, clientId)).toMatchObject({
      outcome: "unchanged",
    });
    expect(dump(clientId)).toEqual(before);
    expect(snapshotCount()).toBe(snapshots);
  });

  it("replaces the business’s row when HMRC’s figures change, a loss kept as a loss", async () => {
    const { clientId } = addItsaClient("main");
    await runLook(deps(), { trigger: "daily" });
    clock = START + DAY;
    await runLook(deps(), { trigger: "daily" });
    const first = summaries(clientId) as Array<Record<string, unknown>>;
    SUMMARIES[UKP] = json({
      total: { income: 900, expenses: 1500.5 },
      loss: { net: 600.5, taxable: 600 },
    });
    try {
      clock = START + 2 * DAY;
      await runLook(deps(), { trigger: "daily" });
    } finally {
      delete SUMMARIES[UKP];
    }
    const rows = summaries(clientId) as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual(first[0]);
    expect(rows[1]).toMatchObject({
      business_id: UKP,
      type_of_business: "uk_property",
      tax_year: "2026-27",
      income_pence: 90000,
      expenses_pence: 150050,
      additions_pence: null,
      deductions_pence: null,
      net_profit_pence: 0,
      taxable_profit_pence: 0,
      net_loss_pence: 60050,
      taxable_loss_pence: 60000,
    });
  });

  it("stores nothing when a summary says not enrolled, without failing the client or touching the relationship, and asks for nothing unless the relationship is ok", async () => {
    const { clientId, relationshipId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    override[BISS_PATH] = { body: "null", outcome: "not_enrolled" };
    clock = START + DAY;
    const before = dump(clientId);
    const look = await runLook(deps(), { trigger: "daily" });
    // The first summary says it; the second is not asked for.
    expect(summaryCalls()).toHaveLength(1);
    expect(count("itsa_biss", clientId)).toBe(0);
    expect(look.outcome).toBe("completed");
    expect(result(look.runId, clientId)).toMatchObject({
      outcome: "unchanged",
      calls: 2,
    });
    expect(stateOf(relationshipId)).toBe("ok");
    expect(dump(clientId)).toEqual(before);

    override = {};
    clock = START + 2 * DAY;
    const planned = (): string[] =>
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now()).map(
        (c) => c.endpoint,
      );
    expect(planned()).toContain(BISS_PATH);
    for (const state of ["not_enrolled", "no_obligations"]) {
      db.prepare("UPDATE hmrc_relationships SET state = ? WHERE id = ?").run(
        state,
        relationshipId,
      );
      expect(planned()).not.toContain(BISS_PATH);
    }
  });

  it("leaves out a summary HMRC refuses for one business and keeps the client’s other answers", async () => {
    const { clientId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    let asked = 0;
    override[BISS_PATH] = () => {
      // The first business asked for is refused; the second answers with figures.
      if (asked++ === 0)
        throw new HmrcCallError("failed", "HMRC refused the request.", {
          hmrc: new HmrcError({
            status: 400,
            code: "RULE_TAX_YEAR_NOT_SUPPORTED",
          }),
        });
      return SUMMARIES[SE];
    };
    clock = START + DAY;
    const look = await runLook(deps(), { trigger: "daily" });
    expect(look.outcome).toBe("completed");
    expect(summaryCalls()).toHaveLength(2);
    expect(result(look.runId, clientId)).toMatchObject({ calls: 3 });
    expect(result(look.runId, clientId)?.outcome).not.toBe("failed");
    // The second business's answer is stored under its own digest.
    expect(summaries(clientId)).toMatchObject([
      { business_id: UKP, type_of_business: "uk_property", net_profit_pence: 850025 },
    ]);
  });
});

describe("HMRC’s answers about the client", () => {
  it("records CLIENT_NOT_MTD_ENROLLED as not_enrolled, reads nothing more, and is checked again", async () => {
    const { clientId, relationshipId } = addItsaClient("main");
    override[QUARTERLY_OBLIGATIONS_PATH] = {
      body: "null",
      outcome: "not_enrolled",
    };
    const look = await runLook(deps(), { trigger: "daily" });
    expect(endpointsCalled()).toEqual([QUARTERLY_OBLIGATIONS_PATH]);
    expect(stateOf(relationshipId)).toBe("not_enrolled");
    expect(result(look.runId, clientId)).toMatchObject({
      outcome: "applied",
      calls: 1,
    });
    expect(count("itsa_obligations", clientId)).toBe(0);

    // Signed up since: the next look reads the client again and the state goes back to ok.
    override = {};
    clock = START + DAY;
    calls = [];
    expect(dueItsaClients(db, "sandbox", now()).map((c) => c.clientId)).toEqual(
      [clientId],
    );
    await runLook(deps(), { trigger: "daily" });
    expect(stateOf(relationshipId)).toBe("ok");
    expect(count("itsa_obligations", clientId)).toBe(4);
  });

  it("records 404 NO_OBLIGATIONS_FOUND for the year as no_obligations, marking the quarters it no longer lists gone", async () => {
    const { clientId, relationshipId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    override[QUARTERLY_OBLIGATIONS_PATH] = {
      body: "null",
      outcome: "no_obligations",
    };
    clock = START + DAY;
    await runLook(deps(), { trigger: "daily" });
    expect(stateOf(relationshipId)).toBe("no_obligations");
    expect(
      db
        .prepare(
          `SELECT count(*) AS n FROM itsa_obligations WHERE client_id = ? AND kind = 'quarterly' AND gone_since IS NOT NULL`,
        )
        .get(clientId),
    ).toEqual({ n: 3 });
    // The tax return is its own answer, and stays.
    expect(
      db
        .prepare(
          `SELECT gone_since FROM itsa_obligations WHERE client_id = ? AND kind = 'tax_return'`,
        )
        .get(clientId),
    ).toEqual({ gone_since: null });

    // Quarterly updates again: the state is ok and the quarters are back.
    override = {};
    clock = START + 2 * DAY;
    await runLook(deps(), { trigger: "daily" });
    expect(stateOf(relationshipId)).toBe("ok");
    expect(
      db
        .prepare(
          `SELECT count(*) AS n FROM itsa_obligations WHERE client_id = ? AND gone_since IS NOT NULL`,
        )
        .get(clientId),
    ).toEqual({ n: 0 });
  });

  it("keeps the last good quarterly answer when one cannot be read, and says so once", async () => {
    const { clientId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    const before = db
      .prepare("SELECT * FROM itsa_obligations WHERE client_id = ? ORDER BY id")
      .all(clientId);
    override[QUARTERLY_OBLIGATIONS_PATH] = json({
      obligations: [
        {
          typeOfBusiness: "self-employment",
          businessId: SE,
          obligationDetails: [
            { periodStartDate: "2026-04-06", status: "open" },
          ],
        },
      ],
    });
    clock = START + DAY;
    await runLook(deps(), { trigger: "daily" });
    expect(
      db
        .prepare(
          "SELECT * FROM itsa_obligations WHERE client_id = ? ORDER BY id",
        )
        .all(clientId),
    ).toEqual(before);
    expect(rejectedIssueKey(clientId, QUARTERLY_OBLIGATIONS_PATH)).toBe(
      `hmrc-sync:${clientId}:rejected:itsa-quarterly`,
    );
    expect(
      db
        .prepare("SELECT title, status FROM data_issues WHERE dedupe_key = ?")
        .get(rejectedIssueKey(clientId, QUARTERLY_OBLIGATIONS_PATH)),
    ).toEqual({
      title: rejectedIssueTitle(QUARTERLY_OBLIGATIONS_PATH),
      status: "open",
    });
    expect(rejectedIssueTitle(QUARTERLY_OBLIGATIONS_PATH)).toContain(
      "Income Tax quarterly updates",
    );
  });

  it("turns HMRC’s refusals into the two answers through the real fetch, and passes anything else on", async () => {
    const refuse = (status: number, code: string): HmrcCallError =>
      new HmrcCallError(
        status === 404 ? "failed" : "not-authorised",
        "refused",
        { hmrc: new HmrcError({ status, code }) },
      );
    const answers: unknown[] = [
      refuse(403, "CLIENT_NOT_MTD_ENROLLED"),
      refuse(404, "NO_OBLIGATIONS_FOUND"),
      refuse(403, "CLIENT_OR_AGENT_NOT_AUTHORISED"),
      { body: { obligations: [] }, nothingHeld: false },
    ];
    const seen: Array<Record<string, unknown>> = [];
    const client: ItsaApiClient = {
      call: (async (c: Record<string, unknown>) => {
        seen.push(c);
        const a = answers.shift();
        if (a instanceof Error) throw a;
        return a;
      }) as unknown as ItsaApiClient["call"],
    };
    const fetch = hmrcItsaSyncFetch(client);
    const r: ItsaSyncRequest = {
      environment: "sandbox",
      connectionId,
      nino: NINO,
      clientId: 1,
      runId: 1,
      endpoint: QUARTERLY_OBLIGATIONS_PATH,
      params: {},
      query: { fromDate: "2026-04-06", toDate: "2027-04-05" },
      signal: new AbortController().signal,
    };
    await expect(fetch(r)).resolves.toEqual({
      body: "null",
      outcome: "not_enrolled",
    });
    await expect(fetch(r)).resolves.toEqual({
      body: "null",
      outcome: "no_obligations",
    });
    await expect(fetch(r)).rejects.toBeInstanceOf(HmrcCallError);
    await expect(fetch(r)).resolves.toEqual({
      body: '{"obligations":[]}',
      date: null,
    });
    expect(seen[0]).toMatchObject({
      api: "obligations",
      method: "GET",
      path: QUARTERLY_OBLIGATIONS_PATH,
      params: { nino: NINO },
      kind: "batch",
      userId: null,
    });
  });
});

describe("the schedule (§27.5)", () => {
  it("reads the status daily from 6 to 30 April, and weekly otherwise", async () => {
    clock = Date.parse("2027-04-09T10:00:00Z");
    const { clientId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    clock += DAY;
    expect(
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now()).map(
        (c) => c.endpoint,
      ),
    ).toEqual([
      QUARTERLY_OBLIGATIONS_PATH,
      ITSA_STATUS_PATH,
      BISS_PATH,
      BISS_PATH,
    ]);
    clock = Date.parse("2027-05-02T10:00:00Z");
    await runLook(deps(), { trigger: "daily" });
    clock += DAY;
    expect(
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now()).map(
        (c) => c.endpoint,
      ),
    ).toEqual([QUARTERLY_OBLIGATIONS_PATH, BISS_PATH, BISS_PATH]);
    clock += 7 * DAY;
    expect(
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now()).map(
        (c) => c.endpoint,
      ),
    ).toEqual([
      QUARTERLY_OBLIGATIONS_PATH,
      TAX_RETURN_OBLIGATIONS_PATH,
      TAX_RETURN_OBLIGATIONS_PATH,
      ITSA_STATUS_PATH,
      BUSINESS_LIST_PATH,
      BISS_PATH,
      BISS_PATH,
    ]);
  });

  it("reads the tax return obligation daily through January, last year’s too until HMRC has it", async () => {
    clock = Date.parse("2028-01-09T10:00:00Z");
    const { clientId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    expect(
      calls
        .filter((c) => c.endpoint === TAX_RETURN_OBLIGATIONS_PATH)
        .map((c) => c.query.taxYear),
    ).toEqual(["2026-27", "2027-28"]);
    clock += DAY;
    const next = plannedItsaCalls(db, "sandbox", clientId, "supporting", now());
    expect(next.map((c) => [c.endpoint, c.key.taxYear])).toEqual([
      [QUARTERLY_OBLIGATIONS_PATH, "2027-28"],
      [TAX_RETURN_OBLIGATIONS_PATH, "2026-27"],
      [TAX_RETURN_OBLIGATIONS_PATH, "2027-28"],
      [BISS_PATH, "2027-28"],
      [BISS_PATH, "2027-28"],
    ]);
    // Once HMRC shows last year's received, only this year's is read.
    override[TAX_RETURN_OBLIGATIONS_PATH] = json({
      obligations: [
        {
          periodStartDate: "2026-04-06",
          periodEndDate: "2027-04-05",
          dueDate: "2028-01-31",
          status: "fulfilled",
          receivedDate: "2028-01-09",
        },
      ],
    });
    await runLook(deps(), { trigger: "daily" });
    clock += DAY;
    expect(
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now())
        .filter((c) => c.endpoint === TAX_RETURN_OBLIGATIONS_PATH)
        .map((c) => c.key.taxYear),
    ).toEqual(["2027-28"]);
    // Outside January, weekly.
    clock = Date.parse("2028-02-03T10:00:00Z");
    await runLook(deps(), { trigger: "daily" });
    clock += DAY;
    expect(
      plannedItsaCalls(db, "sandbox", clientId, "supporting", now()).map(
        (c) => c.endpoint,
      ),
    ).toEqual([QUARTERLY_OBLIGATIONS_PATH, BISS_PATH, BISS_PATH]);
  });

  it("reads nothing of Income Tax in production until HMRC confirms access, nor without an Income Tax fetch", async () => {
    addItsaClient("main");
    expect(
      dueItsaClients(db, "production", now(), { productionSubscribed: false }),
    ).toEqual([]);
    await runLook(deps({ itsaFetch: undefined }), { trigger: "daily" });
    expect(calls).toEqual([]);
  });

  it("checks an Income Tax row again 65 minutes after it is marked filed, with the grace ending at the end of the next working day", async () => {
    const { clientId } = addItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    // Filed on Friday 13 November 2026 at 15:00.
    const markedAt = Date.parse("2026-11-13T15:00:00Z");
    db.prepare(
      `INSERT INTO deadlines (client_id, kind, period_end, period_start, source, due_date, basis, rule, origin, status, done_on, done_at)
       VALUES (?, 'mtd_update', '2026-10-05', '2026-07-06', '', '2026-11-07', 'b', 'mtd.hmrc@1', 'manual', 'filed', '2026-11-13', ?)`,
    ).run(clientId, new Date(markedAt).toISOString());
    clock = markedAt + 60 * 60_000;
    expect(afterFilingDue(db, "sandbox", now())).toEqual([]);
    clock = markedAt + 66 * 60_000;
    expect(afterFilingDue(db, "sandbox", now())).toEqual([clientId]);
    calls = [];
    await runLook(deps(), { trigger: "after_filing", due: [clientId] });
    expect(endpointsCalled()[0]).toBe(QUARTERLY_OBLIGATIONS_PATH);
    expect(
      afterFilingWindow("mtd_update", "2026-11-13", new Date(markedAt))
        ?.graceEnds,
    ).toBe("2026-11-16");
    expect(pastFilingGrace("mtd_update", "2026-11-13", "2026-11-16")).toBe(
      false,
    );
    expect(pastFilingGrace("mtd_update", "2026-11-13", "2026-11-17")).toBe(
      true,
    );
  });
});

describe("HMRC’s Income Tax facts feed the deadlines (P8.81a; 07 §27.1, §27.3)", () => {
  const VRN = "100000001";
  const ninoFp = (nino: string): string =>
    fingerprintField(nino, FINGERPRINT_CONTEXT["MTD-IT"]);

  /**
   * A sole trader on MTD for Income Tax, its relationship made with the NINO it has (the real fingerprint)
   * and a person's confirmation that HMRC's person for it is this client (OD-74 (b), P8.83b: migration
   * 1231's trigger keeps the confirmation's fingerprint with its time), every client fed.
   */
  function fedItsaClient(
    agentType: "main" | "supporting" | null,
    code = "IT101",
  ): { clientId: number; relationshipId: number } {
    const c = addItsaClient(agentType, code);
    db.prepare(
      "UPDATE hmrc_relationships SET identifier_fp = ?, identity_confirmed_at = ? WHERE id = ?",
    ).run(ninoFp(NINO), now().toISOString(), c.relationshipId);
    db.prepare(
      "INSERT INTO client_services (client_id, service, frequency) VALUES (?, 'mtd_income_tax', 'quarterly')",
    ).run(c.clientId);
    return c;
  }

  const rows = (clientId: number, kind: string) =>
    db
      .prepare(
        "SELECT period_start, period_end, due_date, status, done_on, rule, basis FROM deadlines WHERE client_id = ? AND kind = ? ORDER BY period_end",
      )
      .all(clientId, kind) as Array<{
      period_start: string | null;
      period_end: string;
      due_date: string;
      status: string;
      done_on: string | null;
      rule: string;
      basis: string;
    }>;
  const hmrcMade = (clientId: number, kind: string) =>
    rows(clientId, kind).filter((r) => /^(mtd|sa)\.hmrc@/.test(r.rule));
  const today = () => "2026-11-09" as const;

  beforeEach(() => {
    registerHmrcDeadlineFacts({ packaged: false });
    setSetting(db, "hmrc", FACT_KEYS.feedsDeadlines, "all");
    setSetting(db, "hmrc", "feeds_deadlines_basis", savedFeedBasis(db, savedFeedEnvironment(db)));
  });
  afterEach(() => {
    clearDeadlineFactSources();
  });

  it("gives a synced main agent’s client its MTD update slots and tax return from HMRC, and a second look changes nothing", async () => {
    const { clientId } = fedItsaClient("main");
    await runLook(deps(), { trigger: "daily" });
    const feed = hmrcDeadlineFacts(db, [clientId], today(), {
      packaged: false,
    }).get(clientId)?.hmrc?.itsa;
    expect(feed?.state).toBe("ok");
    expect(feed?.agentType).toBe("main");
    expect(feed?.complete).toEqual({ from: "2026-04-06", to: "2027-04-05" });
    expect(feed?.statuses).toEqual([
      { taxYear: "2026-27", status: "mtd_mandated" },
      { taxYear: "2027-28", status: "mtd_voluntary" },
    ]);
    expect(
      feed?.obligations.map((o) => [o.kind, o.business, o.end, o.status]),
    ).toEqual([
      ["quarterly", UKP, "2026-06-30", "open"],
      ["quarterly", SE, "2026-07-05", "fulfilled"],
      ["quarterly", SE, "2026-10-05", "open"],
      ["tax_return", null, "2027-04-05", "open"],
    ]);
    expect(JSON.stringify(feed)).not.toContain(NINO);

    const updates = hmrcMade(clientId, "mtd_update");
    expect(
      updates.map((r) => [r.period_start, r.period_end, r.due_date, r.status]),
    ).toEqual([
      // The first slot: the property business’s calendar quarter and the trade’s standard one; one received.
      ["2026-04-01", "2026-07-05", "2026-08-07", "open"],
      ["2026-07-06", "2026-10-05", "2026-11-07", "open"],
    ]);
    expect(updates.every((r) => r.rule.startsWith("mtd.hmrc@"))).toBe(true);
    expect(updates[0]!.basis).toContain("2 businesses, 1 received");
    const sa = hmrcMade(clientId, "self_assessment");
    expect(sa.map((r) => [r.period_end, r.due_date, r.status])).toEqual([
      ["2027-04-05", "2028-01-31", "open"],
    ]);
    expect(sa[0]!.rule).toMatch(/^sa\.hmrc@/);
    expect(sa[0]!.basis).not.toContain("main agent");

    const before = dump(clientId);
    clock += DAY;
    await runLook(deps(), { trigger: "daily" });
    expect(dump(clientId).deadlines).toEqual(before.deadlines);
  });

  it("says a supporting agent’s tax return is filed by the client’s main agent", async () => {
    const { clientId } = fedItsaClient("supporting");
    await runLook(deps(), { trigger: "daily" });
    const sa = hmrcMade(clientId, "self_assessment");
    expect(sa).toHaveLength(1);
    expect(sa[0]!.basis).toContain("filed by the client’s main agent");
    expect(hmrcMade(clientId, "mtd_update")).toHaveLength(2);
  });

  it("keeps the projection, with the plan problem, for a client HMRC says is not signed up", async () => {
    const { clientId, relationshipId } = fedItsaClient("main");
    override[QUARTERLY_OBLIGATIONS_PATH] = {
      body: "null",
      outcome: "not_enrolled",
    };
    await runLook(deps(), { trigger: "daily" });
    expect(stateOf(relationshipId)).toBe("not_enrolled");
    expect(
      hmrcDeadlineFacts(db, [clientId], today(), { packaged: false }).get(
        clientId,
      )?.hmrc?.itsa?.state,
    ).toBe("not_enrolled");
    expect(hmrcMade(clientId, "mtd_update")).toEqual([]);
    expect(rows(clientId, "mtd_update").length).toBeGreaterThan(0);
    expect(
      rows(clientId, "mtd_update").every((r) => r.rule.startsWith("mtd.7th@")),
    ).toBe(true);
    const seen = clientDeadlines(db, actorFor("partner"), clientId, now());
    expect(seen.cannotWorkOut.map((p) => p.need)).toContainEqual(
      expect.stringMatching(
        /^Not signed up for Making Tax Digital for Income Tax \(HMRC/,
      ),
    );
  });

  it("feeds nobody while the setting is off, and never a NINO other than the client’s own", async () => {
    const { clientId, relationshipId } = fedItsaClient("main");
    setSetting(db, "hmrc", FACT_KEYS.feedsDeadlines, "off");
    await runLook(deps(), { trigger: "daily" });
    expect(hmrcMade(clientId, "mtd_update")).toEqual([]);
    expect(
      hmrcDeadlineFacts(db, [clientId], today(), { packaged: false }).get(
        clientId,
      ),
    ).toBeUndefined();
    setSetting(db, "hmrc", FACT_KEYS.feedsDeadlines, "all");
    setSetting(db, "hmrc", "feeds_deadlines_basis", savedFeedBasis(db, savedFeedEnvironment(db)));
    db.prepare(
      "UPDATE hmrc_relationships SET identifier_fp = ? WHERE id = ?",
    ).run(ninoFp("AB123456C"), relationshipId);
    expect(
      hmrcDeadlineFacts(db, [clientId], today(), { packaged: false }).get(
        clientId,
      ),
    ).toBeUndefined();
    // Sandbox rows never feed an installed copy.
    db.prepare(
      "UPDATE hmrc_relationships SET identifier_fp = ? WHERE id = ?",
    ).run(ninoFp(NINO), relationshipId);
    expect(
      hmrcDeadlineFacts(db, [clientId], today(), { packaged: true }).size,
    ).toBe(0);
    expect(ninoFingerprint(encryptField(NINO, SEALED.clientNino))).toBe(
      ninoFp(NINO),
    );
  });

  it("freezes the Income Tax rows when the NINO changes and leaves the VAT feed live (P8.80a)", async () => {
    const { clientId } = fedItsaClient("main");
    // The client is fed for VAT too: confirmed, its obligations accepted.
    const at = now().toISOString();
    db.prepare("UPDATE clients SET vat_number = ? WHERE id = ?").run(
      `GB ${VRN}`,
      clientId,
    );
    db.prepare(
      "INSERT INTO client_services (client_id, service, frequency) VALUES (?, 'vat', 'quarterly')",
    ).run(clientId);
    db.prepare(
      `INSERT INTO hmrc_relationships (environment, client_id, service, connection_id, identifier_fp, state, state_since, identity_confirmed_at) VALUES ('sandbox', ?, 'MTD-VAT', NULL, ?, 'ok', ?, ?)`,
    ).run(clientId, vatFingerprint(VRN), at, at);
    db.prepare(
      `INSERT INTO vat_obligations (environment, client_id, period_start, period_end, due_date, status, received_on, period_key, first_seen_at, last_seen_at) VALUES ('sandbox', ?, '2026-07-01', '2026-09-30', '2026-11-07', 'open', NULL, '26A3', ?, ?)`,
    ).run(clientId, at, at);
    const snap = db.prepare(
      `INSERT INTO hmrc_snapshots (environment, client_id, service, endpoint, request_key, window_from, window_to, body, content_hash, parser_version, state, fetched_at, decided_at)
       VALUES ('sandbox', ?, 'MTD-VAT', ?, ?, ?, ?, '{}', ?, 'vat-1.0/1', 'accepted', ?, ?)`,
    );
    snap.run(
      clientId,
      OBLIGATIONS_PATH,
      "status=O",
      null,
      null,
      "a".repeat(64),
      at,
      at,
    );
    snap.run(
      clientId,
      OBLIGATIONS_PATH,
      "from=2026-01-01&status=F&to=2026-12-31",
      "2026-01-01",
      "2026-12-31",
      "c".repeat(64),
      at,
      at,
    );

    await runLook(deps(), { trigger: "daily" });
    const updates = hmrcMade(clientId, "mtd_update");
    expect(updates).toHaveLength(2);
    expect(
      rows(clientId, "vat_return").some((r) => r.rule.startsWith("vat.hmrc@")),
    ).toBe(true);

    // A new NINO on the client: the Income Tax feed stops, its rows kept with their dates.
    db.prepare("UPDATE clients SET nino_enc = ? WHERE id = ?").run(
      encryptField("AB123456C", SEALED.clientNino),
      clientId,
    );
    const facts = hmrcDeadlineFacts(db, [clientId], today(), {
      packaged: false,
    }).get(clientId)?.hmrc;
    expect(facts?.itsa?.state).toBe("stopped");
    expect(facts?.itsa?.complete).toBeNull();
    expect(facts?.vat?.state).toBe("ok");
    clock += DAY;
    await runLook(deps(), { trigger: "daily" });
    const after = hmrcMade(clientId, "mtd_update");
    expect(after.map((r) => [r.period_end, r.due_date, r.status])).toEqual(
      updates.map((r) => [r.period_end, r.due_date, r.status]),
    );
    expect(
      after
        .filter((r) => r.status === "open")
        .every((r) => /no longer updated/.test(r.basis)),
    ).toBe(true);
    expect(
      rows(clientId, "vat_return")
        .filter((r) => r.rule.startsWith("vat.hmrc@"))
        .every((r) => !/no longer updated/.test(r.basis)),
    ).toBe(true);
  });

  it("no longer checks a filed MTD update once HMRC shows every business’s quarter in its slot received", async () => {
    const { clientId } = fedItsaClient("main");
    await runLook(deps(), { trigger: "daily" });
    // The second slot (to 5 October) is filed here; HMRC still shows it open.
    const markedAt = Date.parse("2026-11-10T09:00:00Z");
    db.prepare(
      "UPDATE deadlines SET status = 'filed', done_on = '2026-11-10', done_at = ? WHERE client_id = ? AND kind = 'mtd_update' AND period_end = '2026-10-05'",
    ).run(new Date(markedAt).toISOString(), clientId);
    clock = markedAt + 66 * 60_000;
    expect(afterFilingDue(db, "sandbox", now())).toEqual([clientId]);
    // HMRC now shows it received.
    db.prepare(
      "UPDATE itsa_obligations SET status = 'fulfilled', received_on = '2026-11-10' WHERE client_id = ? AND kind = 'quarterly' AND period_end = '2026-10-05'",
    ).run(clientId);
    expect(afterFilingDue(db, "sandbox", now())).toEqual([]);
    // A slot with one business still open stays due: the first slot, filed, its property quarter open at HMRC.
    db.prepare(
      "UPDATE deadlines SET status = 'filed', done_on = '2026-11-10', done_at = ? WHERE client_id = ? AND kind = 'mtd_update' AND period_end = '2026-07-05'",
    ).run(new Date(markedAt).toISOString(), clientId);
    expect(afterFilingDue(db, "sandbox", now())).toEqual([clientId]);
    db.prepare(
      "UPDATE itsa_obligations SET status = 'fulfilled', received_on = '2026-08-06' WHERE client_id = ? AND business_id = ? AND period_end = '2026-06-30'",
    ).run(clientId, UKP);
    expect(afterFilingDue(db, "sandbox", now())).toEqual([]);
    // The tax return: received once HMRC shows the year's obligation fulfilled.
    db.prepare(
      "UPDATE deadlines SET status = 'filed', done_on = '2026-11-10', done_at = ? WHERE client_id = ? AND kind = 'self_assessment' AND tax_year = '2026-27'",
    ).run(new Date(markedAt).toISOString(), clientId);
    expect(afterFilingDue(db, "sandbox", now())).toEqual([clientId]);
    db.prepare(
      "UPDATE itsa_obligations SET status = 'fulfilled', received_on = '2026-11-10' WHERE client_id = ? AND kind = 'tax_return' AND tax_year = '2026-27'",
    ).run(clientId);
    expect(afterFilingDue(db, "sandbox", now())).toEqual([]);
  });
});
