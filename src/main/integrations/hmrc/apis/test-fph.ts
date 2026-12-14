/**
 * HMRC's Test Fraud Prevention Headers API (1.0, pinned in config.ts), for
 * *Check the fraud-prevention headers* in Settings → HMRC → Diagnostics and
 * the sandbox CI run (07 §26.4, §30.1, §29.9; C7.12, P8.12a).
 *
 *   /test/fraud-prevention-headers/validate
 *       checks the headers sent with this very request.
 *   /test/fraud-prevention-headers/{api}/validation-feedback
 *       HMRC's verdict on the headers of the recent sandbox requests to that
 *       API: `vat-mtd`, and each Income Tax API.
 *
 * The API exists **only in the sandbox** and reports only on sandbox
 * requests: config.ts marks it sandbox-only, so HmrcClient refuses it in
 * production before anything is sent. Both endpoints are
 * application-restricted (the client-credentials token). Every call goes
 * through HmrcClient (P8.11), which adds the fraud headers for the call's
 * connection method and writes the API log; nothing here retries.
 *
 * Each header's result is returned: every header the method sends (from
 * HEADERS_BY_METHOD) is `valid` unless HMRC names it, and a header HMRC
 * names that the app does not send is listed too.
 */
import type { ConnectionMethod } from '../fph/collect'
import { HEADERS_BY_METHOD } from '../fph/headers'
import { METHOD_FOR_KIND, type HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'

export const VALIDATE_PATH = '/test/fraud-prevention-headers/validate'
export const FEEDBACK_PATH = '/test/fraud-prevention-headers/{api}/validation-feedback'

/**
 * The APIs whose feedback is read, by HMRC's name for them in the path:
 * `vat-mtd` (HMRC's documented example) and the Income Tax APIs of R2. The
 * Income Tax names are unverified until the sandbox answers them; an
 * unknown name comes back as HMRC's 404, read as *no feedback*.
 */
export const FEEDBACK_APIS = [
  'vat-mtd',
  'self-assessment-individual-details-api',
  'business-details-api',
  'obligations-api',
  'individual-calculations-api',
  'self-assessment-accounts-api',
  'business-income-source-summary-api'
] as const
export type FeedbackApi = (typeof FEEDBACK_APIS)[number]

/** HMRC's overall verdict. */
export type FphCode = 'VALID_HEADERS' | 'POTENTIALLY_INVALID_HEADERS' | 'INVALID_HEADERS'
const FPH_CODES: ReadonlySet<string> = new Set<FphCode>(['VALID_HEADERS', 'POTENTIALLY_INVALID_HEADERS', 'INVALID_HEADERS'])

/** One header's result. */
export interface HeaderResult {
  /** The header as the app names it (`Gov-Client-Timezone`), or as HMRC wrote it for one the app does not send. */
  header: string
  result: 'valid' | 'warning' | 'error'
  /** HMRC's messages for it, errors first. */
  messages: string[]
  /** False for a header HMRC named that this connection method does not send. */
  sent: boolean
}

/** One verdict: the overall code and each header's result. */
export interface FphVerdict {
  code: FphCode | null
  message: string | null
  specVersion: string | null
  headers: HeaderResult[]
}

export interface FeedbackRequest extends FphVerdict {
  path: string | null
  method: string | null
  requestTimestamp: string | null
}

export interface FphFeedback {
  api: FeedbackApi
  connectionMethod: ConnectionMethod
  /** True when HMRC holds no recent requests for that API (its 404). */
  nothingHeld: boolean
  requests: FeedbackRequest[]
}

/** The part of HmrcClient this module uses. */
export type FphClient = Pick<HmrcClient, 'call'>

export interface FphOptions {
  /** `interactive` (the default) sends the DESKTOP_APP_DIRECT set; `batch` the BATCH_PROCESS_DIRECT set. */
  kind?: HmrcCallKind
  userId?: number | null
  signal?: AbortSignal
}

interface RawIssue {
  code?: unknown
  message?: unknown
  headers?: unknown
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const issues = (v: unknown): RawIssue[] => (Array.isArray(v) ? v.filter((i): i is RawIssue => !!i && typeof i === 'object') : [])

/** Each header's result from HMRC's `errors` and `warnings`, against the headers the method sends. */
export function headerResults(raw: { errors?: unknown; warnings?: unknown }, method: ConnectionMethod): HeaderResult[] {
  const sent = HEADERS_BY_METHOD[method]
  const byName = new Map<string, HeaderResult>()
  for (const header of sent) byName.set(header.toLowerCase(), { header, result: 'valid', messages: [], sent: true })
  const apply = (list: RawIssue[], result: 'warning' | 'error'): void => {
    for (const issue of list) {
      const text = str(issue.message) ?? str(issue.code) ?? ''
      const named = Array.isArray(issue.headers) ? issue.headers.filter((h): h is string => typeof h === 'string') : []
      for (const name of named) {
        const key = name.toLowerCase()
        const r = byName.get(key) ?? { header: name, result: 'valid' as const, messages: [], sent: false }
        if (result === 'error' || r.result === 'valid') r.result = result
        if (text) r.messages.push(text)
        byName.set(key, r)
      }
    }
  }
  apply(issues(raw.errors), 'error')
  apply(issues(raw.warnings), 'warning')
  return [...byName.values()]
}

function verdict(raw: unknown, method: ConnectionMethod): FphVerdict {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const code = str(o.code)
  return {
    code: code !== null && FPH_CODES.has(code) ? (code as FphCode) : null,
    message: str(o.message),
    specVersion: str(o.specVersion),
    headers: headerResults(o, method)
  }
}

/** `/validate`: HMRC's verdict on the headers sent with this request. */
export async function validateHeaders(client: FphClient, o: FphOptions = {}): Promise<FphVerdict & { connectionMethod: ConnectionMethod }> {
  const kind = o.kind ?? 'interactive'
  const method = METHOD_FOR_KIND[kind]
  const r = await client.call({ api: 'test-fraud-prevention-headers', method: 'GET', path: VALIDATE_PATH, kind, userId: o.userId ?? null, signal: o.signal })
  return { ...verdict(r.body, method), connectionMethod: method }
}

/** `validation-feedback` for one API: HMRC's verdict on each recent sandbox request's headers. */
export async function validationFeedback(client: FphClient, api: FeedbackApi, o: FphOptions & { connectionMethod?: ConnectionMethod } = {}): Promise<FphFeedback> {
  const kind = o.kind ?? 'interactive'
  const connectionMethod = o.connectionMethod ?? METHOD_FOR_KIND[kind]
  const r = await client.call({
    api: 'test-fraud-prevention-headers',
    method: 'GET',
    path: FEEDBACK_PATH,
    params: { api },
    query: { connectionMethod },
    kind,
    userId: o.userId ?? null,
    signal: o.signal
  })
  if (r.nothingHeld) return { api, connectionMethod, nothingHeld: true, requests: [] }
  const body = r.body && typeof r.body === 'object' ? (r.body as Record<string, unknown>) : {}
  const list = Array.isArray(body.requests) ? body.requests : []
  const requests = list.map((req): FeedbackRequest => {
    const q = req && typeof req === 'object' ? (req as Record<string, unknown>) : {}
    return { ...verdict({ specVersion: body.specVersion, ...q }, connectionMethod), path: str(q.path), method: str(q.method), requestTimestamp: str(q.requestTimestamp) }
  })
  return { api, connectionMethod, nothingHeld: false, requests }
}

/** The feedback for `vat-mtd` and each Income Tax API, in FEEDBACK_APIS order; a failure for one API stops the check. */
export async function allValidationFeedback(client: FphClient, o: FphOptions & { connectionMethod?: ConnectionMethod } = {}): Promise<FphFeedback[]> {
  const out: FphFeedback[] = []
  for (const api of FEEDBACK_APIS) out.push(await validationFeedback(client, api, o))
  return out
}
