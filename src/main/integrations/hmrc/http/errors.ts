/**
 * `HmrcError`: one failed HMRC API call (07 §25.3 "error format", §26.3,
 * §28; C7.7).
 *
 * HMRC answers a failure with `{ code, message, errors?: [{ code, message,
 * path? }] }` (KB §B11). The error keeps all of it, with the HTTP status
 * and HMRC's correlation id, so the client (§26.3's one retry policy) can
 * decide what to do and the API log can record the code. Its `message` is
 * never HMRC's developer text: it is the plain sentence and the next step
 * from src/shared/domain/hmrc/errors.ts, which is what a person may see.
 * HMRC's own message stays on `hmrcMessage`, for Diagnostics only.
 *
 * A body is read only for its code, message and paths; nothing else of it
 * is kept, so a VRN or NINO echoed back by HMRC never travels with the
 * error.
 */
import { explainHmrcError, primaryHmrcErrorCode, type HmrcErrorExplanation } from '@shared/domain/hmrc/errors'

/** One entry of HMRC's `errors[]`. */
export interface HmrcErrorDetail {
  code: string
  message: string
  /** The JSON path HMRC names, e.g. `/totalVatDue`, when it gives one. */
  path?: string
}

/** HMRC's error body, as documented. */
export interface HmrcErrorBody {
  code: string
  message: string
  errors: HmrcErrorDetail[]
}

/** HMRC's correlation header, kept in the API log when present. */
export const CORRELATION_HEADER = 'X-CorrelationId'

/** At most this many inner errors are kept; HMRC lists one per bad field. */
const MAX_DETAILS = 50

/** At most this many characters of HMRC's own message are kept. */
const MAX_MESSAGE = 500

const text = (v: unknown, max = MAX_MESSAGE): string => (typeof v === 'string' ? v.slice(0, max) : '')

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function detail(v: unknown): HmrcErrorDetail | null {
  if (!isRecord(v) || typeof v.code !== 'string' || !v.code) return null
  const d: HmrcErrorDetail = { code: text(v.code, 100), message: text(v.message) }
  if (typeof v.path === 'string' && v.path) d.path = text(v.path, 200)
  return d
}

/**
 * HMRC's error body from a response's text, or null when it is not one
 * (empty, not JSON, or no `code`). Some HMRC services send only `errors[]`
 * under a generic code; a body with an `errors[]` but no outer code takes
 * the first inner code.
 */
export function parseHmrcErrorBody(raw: string): HmrcErrorBody | null {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return null
  }
  if (!isRecord(json)) return null
  const errors = Array.isArray(json.errors) ? json.errors.map(detail).filter((d): d is HmrcErrorDetail => d !== null).slice(0, MAX_DETAILS) : []
  const code = typeof json.code === 'string' && json.code ? text(json.code, 100) : (errors[0]?.code ?? '')
  if (!code) return null
  return { code, message: text(json.message), errors }
}

export interface HmrcErrorInit {
  /** The HTTP status; null when HMRC was not reached or did not answer in time. */
  status: number | null
  /** HMRC's code, or the app's own (`NETWORK_ERROR`, `TIMEOUT`, `UNEXPECTED_RESPONSE`). */
  code: string
  /** HMRC's developer message; kept for Diagnostics, never shown as the error's message. */
  hmrcMessage?: string
  errors?: HmrcErrorDetail[]
  correlationId?: string | null
  cause?: unknown
}

/** One failed HMRC call: HMRC's `{ code, message, errors[] }`, the status, and the sentence a person reads. */
export class HmrcError extends Error {
  readonly status: number | null
  readonly code: string
  readonly hmrcMessage: string
  readonly errors: readonly HmrcErrorDetail[]
  readonly correlationId: string | null
  /** The plain sentence, the action and the next step, from the shared mapper. */
  readonly explanation: HmrcErrorExplanation

  constructor(init: HmrcErrorInit) {
    const errors = init.errors ?? []
    const explanation = explainHmrcError(primaryHmrcErrorCode(init.code, errors), init.status)
    super(`${explanation.sentence} ${explanation.next}`)
    this.name = 'HmrcError'
    this.status = init.status
    this.code = init.code
    this.hmrcMessage = init.hmrcMessage ?? ''
    this.errors = errors
    this.correlationId = init.correlationId ?? null
    this.explanation = explanation
    if (init.cause !== undefined) this.cause = init.cause
  }

  /** Every code in the answer: the outer one, then each inner one, without repeats. */
  get codes(): string[] {
    return [...new Set([this.code, ...this.errors.map((e) => e.code)])]
  }

  /** True when the answer, or one of its inner errors, has this code. */
  has(code: string): boolean {
    return this.code === code || this.errors.some((e) => e.code === code)
  }

  /** HMRC was not reached, or did not answer in time. */
  get unreached(): boolean {
    return this.status === null
  }
}

/** The part of a response an error needs. */
export interface HmrcErrorResponse {
  status: number
  headers: { get(name: string): string | null }
}

/**
 * The error for a non-2xx answer and its body's text. A body that is not
 * HMRC's error format still gives an error, under `HTTP_<status>`, so the
 * status decides what a person reads.
 */
export function hmrcErrorFromResponse(res: HmrcErrorResponse, bodyText: string): HmrcError {
  const body = parseHmrcErrorBody(bodyText)
  return new HmrcError({
    status: res.status,
    code: body?.code ?? `HTTP_${res.status}`,
    hmrcMessage: body?.message,
    errors: body?.errors,
    correlationId: res.headers.get(CORRELATION_HEADER)
  })
}

/** The error for a call that never got an answer: a timeout, or the network or proxy refused it. */
export function hmrcErrorFromFailure(cause: unknown): HmrcError {
  const name = cause instanceof Error ? cause.name : ''
  const timedOut = name === 'TimeoutError' || name === 'AbortError'
  return new HmrcError({ status: null, code: timedOut ? 'TIMEOUT' : 'NETWORK_ERROR', cause })
}

/** The error for a 2xx answer whose body the app could not read. */
export function hmrcUnexpectedResponse(status: number, correlationId: string | null = null, cause?: unknown): HmrcError {
  return new HmrcError({ status, code: 'UNEXPECTED_RESPONSE', correlationId, cause })
}
