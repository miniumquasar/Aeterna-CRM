/**
 * The HMRC API log writer (07 §26.3 last paragraph, §27.2 row 1211, §28;
 * C7.11, P8.11): one `hmrc_api_log` row per HTTP attempt HmrcClient makes,
 * whatever came of it (migration 1211, P8.10).
 *
 *   kept    when, the environment, the run, the connection, the person (only
 *           for a person's own call; a batch call has none), the client, the
 *           API and its pinned version, the method, the path **template**,
 *           the status, HMRC's error code and correlation id, the duration,
 *           the attempt number, the connection method, the fraud headers left
 *           out, and HMRC's `Deprecation` and `Sunset` headers.
 *   never   a token, a body, a period key, a VRN or a NINO. The entry has no
 *           field for any of them, and a path template with six digits in a
 *           row (a filled-in VRN or NINO) is refused here, before the table's
 *           own CHECK would refuse it.
 *
 * Rows are never changed; they are kept 24 months (OD-44) and pruned by age.
 */
import type { Db } from '../../db/connection'
import type { HmrcEnvironment } from './config'
import type { ConnectionMethod, FraudHeader } from './fph/collect'

/** How long a row is kept (OD-44). */
export const API_LOG_RETENTION_MONTHS = 24

/** The most characters kept of a header HMRC sent (correlation id, Deprecation, Sunset). */
const MAX_HEADER = 200

export type HmrcLogMethod = 'GET' | 'POST' | 'PUT' | 'DELETE'

/** One HTTP attempt, as the log keeps it. */
export interface HmrcApiLogEntry {
  environment: HmrcEnvironment
  requestedAt: Date
  runId?: number | null
  connectionId?: number | null
  /** The person who started the call; must be null for a batch call. */
  userId?: number | null
  clientId?: number | null
  api: string
  apiVersion: string
  method: HmrcLogMethod
  /** The path with its identifiers as placeholders, e.g. `/organisations/vat/{vrn}/obligations`. */
  pathTemplate: string
  /** Null when no response came (a network error, the timeout, a cancel). */
  status: number | null
  errorCode?: string | null
  correlationId?: string | null
  durationMs: number
  /** 1 for the first try of a call, then 2, 3, … for each retry. */
  attempt: number
  connectionMethod: ConnectionMethod
  omittedHeaders?: readonly FraudHeader[]
  deprecation?: string | null
  sunset?: string | null
  /** Gov-Test-Scenario; sandbox only. */
  testScenario?: string | null
}

/** A path template that would put an identifier in the log. */
export class HmrcLogRefused extends Error {}

/** Six digits in a row: a VRN, a NINO's digits, a UTR. */
const IDENTIFIER_RUN = /\d{6}/

/** True when the template is a path (starts with `/`), has no query and no run of six digits. */
export function isSafePathTemplate(template: string): boolean {
  return template.startsWith('/') && !template.includes('?') && !IDENTIFIER_RUN.test(template)
}

const clean = (v: string | null | undefined, max = MAX_HEADER): string | null => {
  const t = v?.trim().slice(0, max) ?? ''
  return t ? t : null
}

/**
 * Writes one attempt. Throws HmrcLogRefused for a template that could carry
 * an identifier, a batch call that names a person, or a test scenario
 * outside the sandbox; the table's CHECKs say the same.
 */
export function writeApiLog(db: Db, e: HmrcApiLogEntry): number {
  if (!isSafePathTemplate(e.pathTemplate)) throw new HmrcLogRefused('An HMRC path template must start with / and carry no identifier or query.')
  const userId = e.userId ?? null
  if (e.connectionMethod === 'BATCH_PROCESS_DIRECT' && userId !== null) throw new HmrcLogRefused('A batch call to HMRC is logged without a person.')
  const testScenario = clean(e.testScenario)
  if (testScenario !== null && e.environment !== 'sandbox') throw new HmrcLogRefused('A test scenario is sent to the sandbox only.')
  const r = db
    .prepare(
      `INSERT INTO hmrc_api_log (environment, requested_at, run_id, connection_id, user_id, client_id, api, api_version, method, path_template,
         status, error_code, correlation_id, duration_ms, attempt, connection_method, omitted_headers, deprecation, sunset, test_scenario)
       VALUES (@environment, @requestedAt, @runId, @connectionId, @userId, @clientId, @api, @apiVersion, @method, @pathTemplate,
         @status, @errorCode, @correlationId, @durationMs, @attempt, @connectionMethod, @omittedHeaders, @deprecation, @sunset, @testScenario)`
    )
    .run({
      environment: e.environment,
      requestedAt: e.requestedAt.toISOString(),
      runId: e.runId ?? null,
      connectionId: e.connectionId ?? null,
      userId,
      clientId: e.clientId ?? null,
      api: e.api,
      apiVersion: e.apiVersion,
      method: e.method,
      pathTemplate: e.pathTemplate,
      status: e.status,
      errorCode: clean(e.errorCode, 100),
      correlationId: clean(e.correlationId),
      durationMs: Math.max(0, Math.round(e.durationMs)),
      attempt: Math.max(1, Math.floor(e.attempt)),
      connectionMethod: e.connectionMethod,
      omittedHeaders: JSON.stringify([...new Set(e.omittedHeaders ?? [])]),
      deprecation: clean(e.deprecation),
      sunset: clean(e.sunset),
      testScenario
    })
  return Number(r.lastInsertRowid)
}

/** Deletes the rows older than the 24 months kept (OD-44); returns how many went. */
export function pruneApiLog(db: Db, now: Date, months = API_LOG_RETENTION_MONTHS): number {
  const cutoff = new Date(now.getTime())
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months)
  return db.prepare('DELETE FROM hmrc_api_log WHERE requested_at < ?').run(cutoff.toISOString()).changes
}
