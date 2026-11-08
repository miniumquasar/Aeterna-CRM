/**
 * HMRC's error codes as a person reads them (07 §25.3 "error format",
 * §26.3, §28; C7.7). HMRC answers a failed call with
 * `{ code, message, errors?: [{ code, message, path? }] }` (KB §B11), and
 * its own `message` is written for developers. The product never shows it:
 * each documented code maps to one plain sentence (what happened) and one
 * action (what to do next). The main process's `HmrcError`
 * (src/main/integrations/hmrc/http/errors.ts) carries the code; screens
 * and notifications show the explanation.
 *
 * Pure: no imports, no network. The codes are HMRC's own spelling, from the
 * API platform's common errors, the OAuth token endpoint, Agent
 * Authorisation 2.0, VAT (MTD) 1.0 and the Income Tax APIs of Release 2.
 * A code HMRC adds later, or one this list lacks, falls back to the HTTP
 * status, so nothing is ever shown raw.
 */

/** What a person, or the app, should do about an error. */
export type HmrcErrorAction =
  /** A partner connects to HMRC again (the grant was revoked, ran out or was lost). */
  | 'reconnect'
  /** The app's HMRC set-up is wrong (scope, subscription, request format): tell the software supplier. */
  | 'contact_supplier'
  /** The practice is not authorised for this client: request authorisation. */
  | 'request_authorisation'
  /** A detail on the client's record (VAT number, NINO, postcode, date) is wrong or missing. */
  | 'check_record'
  /** The VAT return or other submission has to be corrected before it is sent again. */
  | 'correct_submission'
  /** Something may already be with HMRC: check before doing anything else. */
  | 'check_submission'
  /** HMRC is busy or down for a while; the app tries again later by itself. */
  | 'try_later'
  /** HMRC holds nothing for this request; not a fault. */
  | 'nothing_held'
  /** The connection or app settings in Settings → HMRC need a look. */
  | 'check_settings'

export interface HmrcErrorExplanation {
  /** HMRC's code as received (upper case for API codes, lower case for OAuth's), or the local code. */
  code: string
  /** One plain sentence: what happened. */
  sentence: string
  action: HmrcErrorAction
  /** One plain sentence: what to do next. */
  next: string
}

/** The sentence for each action, unless a code says something more precise. */
export const HMRC_ACTION_TEXT: Readonly<Record<HmrcErrorAction, string>> = {
  reconnect: 'A partner needs to connect to HMRC again in Settings → HMRC.',
  contact_supplier: 'Tell your software supplier, quoting the code shown in Diagnostics.',
  request_authorisation: 'Ask the client to authorise the practice: use Request authorisation on the client’s HMRC tab.',
  check_record: 'Check the details on the client’s record and try again.',
  correct_submission: 'Correct the return and submit it again.',
  check_submission: 'Check what HMRC already holds before submitting anything else.',
  try_later: 'Nothing to do now; the app will try again later.',
  nothing_held: 'Nothing to do.',
  check_settings: 'Check Settings → HMRC and try again.'
}

type Entry = readonly [sentence: string, action: HmrcErrorAction, next?: string]

/**
 * Every documented code: the sentence, the action and, where the action's
 * usual sentence is not precise enough, a sentence of its own.
 */
export const HMRC_ERROR_CODES: Readonly<Record<string, Entry>> = {
  // ── The API platform's common errors (every API) ─────────────────────────
  INVALID_CREDENTIALS: ['HMRC did not accept this connection’s sign-in.', 'reconnect'],
  MISSING_CREDENTIALS: ['The request reached HMRC without the connection’s sign-in.', 'check_settings'],
  UNAUTHORIZED: ['HMRC did not accept this connection’s sign-in for this request.', 'reconnect'],
  INVALID_SCOPE: ['The HMRC connection does not include permission for this service.', 'reconnect', 'A partner needs to connect to HMRC again, so that every permission the app uses is granted.'],
  RESOURCE_FORBIDDEN: ['The app is not subscribed to this HMRC service.', 'contact_supplier'],
  FORBIDDEN: ['HMRC refused this request for this client.', 'request_authorisation'],
  CLIENT_OR_AGENT_NOT_AUTHORISED: ['The practice is not authorised at HMRC to act for this client for this service.', 'request_authorisation'],
  ACCEPT_HEADER_INVALID: ['HMRC did not recognise the version of its service the app asked for.', 'contact_supplier'],
  BAD_REQUEST: ['HMRC could not read the request.', 'contact_supplier'],
  INVALID_REQUEST: ['HMRC found a problem with the details sent.', 'check_record'],
  METHOD_NOT_ALLOWED: ['HMRC does not allow this kind of request here.', 'contact_supplier'],
  NOT_FOUND: ['HMRC holds nothing for this request.', 'nothing_held'],
  MATCHING_RESOURCE_NOT_FOUND: ['HMRC holds nothing matching this request.', 'nothing_held'],
  MESSAGE_THROTTLED_OUT: ['HMRC is receiving too many requests just now.', 'try_later'],
  SERVER_ERROR: ['HMRC had a problem answering.', 'try_later'],
  INTERNAL_SERVER_ERROR: ['HMRC had a problem answering.', 'try_later'],
  BAD_GATEWAY: ['HMRC’s service could not be reached through its gateway.', 'try_later'],
  GATEWAY_TIMEOUT: ['HMRC took too long to answer.', 'try_later'],
  SERVICE_UNAVAILABLE: ['HMRC’s service is not available just now.', 'try_later'],
  SCHEDULED_MAINTENANCE: ['HMRC’s service is down for planned maintenance.', 'try_later', 'Nothing to do now; the app will try again in an hour.'],
  RULE_INCORRECT_GOV_TEST_SCENARIO: ['The sandbox test scenario sent is not one this HMRC service knows.', 'check_settings'],
  INVALID_TEST_SCENARIO: ['The sandbox test scenario sent is not one this HMRC service knows.', 'check_settings'],

  // ── The OAuth token endpoint (lower case, as HMRC sends them) ────────────
  invalid_grant: ['HMRC no longer accepts this connection: it was revoked, ran out or was replaced.', 'reconnect'],
  invalid_client: ['HMRC did not accept the app’s client ID or secret.', 'check_settings', 'Check the client ID and secret in Settings → HMRC.'],
  invalid_request: ['HMRC could not read the sign-in request.', 'contact_supplier'],
  invalid_scope: ['HMRC refused a permission the app asked for.', 'contact_supplier'],
  unauthorized_client: ['HMRC has not allowed the app to sign in this way.', 'contact_supplier'],
  unsupported_grant_type: ['HMRC has not allowed the app to sign in this way.', 'contact_supplier'],
  access_denied: ['HMRC sign-in was cancelled.', 'check_settings', 'Press Connect to HMRC to try again.'],
  server_error: ['HMRC had a problem with the sign-in.', 'try_later'],
  temporarily_unavailable: ['HMRC’s sign-in is not available just now.', 'try_later'],

  // ── Agent Authorisation 2.0 ──────────────────────────────────────────────
  AGENT_NOT_SUBSCRIBED: ['This HMRC sign-in is not an agent services account.', 'reconnect', 'Connect to HMRC again with the practice’s agent services account user ID.'],
  NOT_AN_AGENT: ['This HMRC sign-in is not an agent services account.', 'reconnect', 'Connect to HMRC again with the practice’s agent services account user ID.'],
  NO_PERMISSION_ON_AGENCY: ['This HMRC sign-in has no permission to act for the agency.', 'reconnect', 'Connect to HMRC again with a user ID that administers the agent services account.'],
  AGENT_TYPE_NOT_SUPPORTED: ['HMRC does not support this kind of agent for the request.', 'contact_supplier'],
  CLIENT_ID_FORMAT_INVALID: ['The client’s identifier is not in the form HMRC expects.', 'check_record'],
  CLIENT_ID_DOES_NOT_MATCH_SERVICE: ['The client’s identifier does not fit the service asked for.', 'check_record'],
  CLIENT_TYPE_NOT_SUPPORTED: ['HMRC does not accept this type of client for the service.', 'check_record'],
  CLIENT_REGISTRATION_NOT_FOUND: ['HMRC has no registration for this client’s details.', 'check_record'],
  POSTCODE_DOES_NOT_MATCH: ['The postcode does not match the one HMRC holds for this client.', 'check_record'],
  POSTCODE_FORMAT_INVALID: ['The client’s postcode is not a valid UK postcode.', 'check_record'],
  VAT_REG_DATE_DOES_NOT_MATCH: ['The VAT registration date does not match the one HMRC holds.', 'check_record'],
  VAT_REG_DATE_FORMAT_INVALID: ['The VAT registration date is not a valid date.', 'check_record'],
  VAT_CLIENT_INSOLVENT: ['HMRC records this VAT client as insolvent, so authorisation cannot be requested.', 'nothing_held', 'Check with the client or their insolvency practitioner.'],
  SERVICE_NOT_SUPPORTED: ['HMRC does not offer authorisation for this service through software.', 'contact_supplier'],
  DUPLICATE_AUTHORISATION_REQUEST: ['An authorisation request for this client and service is already waiting.', 'nothing_held', 'Give the client the link from the existing request.'],
  ALREADY_AUTHORISED: ['The practice is already authorised for this client and service.', 'nothing_held'],
  RELATIONSHIP_NOT_FOUND: ['HMRC has no authorisation between the practice and this client for the service.', 'request_authorisation'],
  INVITATION_NOT_FOUND: ['HMRC has no authorisation request with this reference.', 'nothing_held'],
  INVALID_INVITATION_STATUS: ['This authorisation request can no longer be changed.', 'nothing_held'],

  // ── VAT (MTD) 1.0 ────────────────────────────────────────────────────────
  VRN_INVALID: ['The VAT number is not a valid 9-digit UK VAT number.', 'check_record'],
  INVALID_VRN: ['The VAT number is not a valid 9-digit UK VAT number.', 'check_record'],
  INVALID_DATE_FROM: ['The start date of the period asked for is not valid.', 'contact_supplier'],
  INVALID_DATE_TO: ['The end date of the period asked for is not valid.', 'contact_supplier'],
  INVALID_DATE_RANGE: ['The dates asked for are not a range HMRC accepts.', 'contact_supplier'],
  DATE_FROM_INVALID: ['The start date of the period asked for is not valid.', 'contact_supplier'],
  DATE_TO_INVALID: ['HMRC will not accept that end date yet.', 'try_later'],
  DATE_RANGE_INVALID: ['The dates asked for are not a range HMRC accepts.', 'contact_supplier'],
  DATE_RANGE_TOO_LARGE: ['The dates asked for span more than HMRC allows at once.', 'contact_supplier'],
  INVALID_STATUS: ['The status asked for is not one HMRC recognises.', 'contact_supplier'],
  PERIOD_KEY_INVALID: ['HMRC does not recognise this VAT period.', 'check_submission', 'Refresh the client’s VAT periods from HMRC and choose the period again.'],
  TAX_PERIOD_NOT_ENDED: ['This VAT period has not ended yet, so its return cannot be submitted.', 'correct_submission', 'Submit the return after the period ends.'],
  DUPLICATE_SUBMISSION: ['HMRC already holds a return for this VAT period.', 'check_submission', 'Check the client’s filed returns; a return already accepted cannot be sent again.'],
  NOT_FINALISED: ['The return was not confirmed with the declaration.', 'correct_submission', 'Tick the declaration and submit again.'],
  INVALID_MONETARY_AMOUNT: ['An amount on the return is not one HMRC accepts.', 'correct_submission'],
  INVALID_NUMERIC_VALUE: ['An amount on the return is not a valid number.', 'correct_submission'],
  VAT_TOTAL_VALUE: ['Box 3 is not the total of boxes 1 and 2.', 'correct_submission'],
  VAT_NET_VALUE: ['Box 5 is not the difference between boxes 3 and 4.', 'correct_submission'],
  INVALID_SUBMISSION: ['HMRC could not accept the return as sent.', 'correct_submission'],
  INSOLVENT_TRADER: ['HMRC records this client as an insolvent trader.', 'nothing_held', 'The insolvency practitioner may now file; check with them.'],
  RULE_INSOLVENT_TRADER: ['HMRC records this client as an insolvent trader.', 'nothing_held', 'The insolvency practitioner may now file; check with them.'],

  // ── Income Tax (Release 2: individual details, obligations, calculations) ─
  FORMAT_NINO: ['The National Insurance number is not in a valid form.', 'check_record'],
  FORMAT_TAX_YEAR: ['The tax year asked for is not in the form HMRC expects.', 'contact_supplier'],
  FORMAT_FROM_DATE: ['The start date asked for is not valid.', 'contact_supplier'],
  FORMAT_TO_DATE: ['The end date asked for is not valid.', 'contact_supplier'],
  FORMAT_BUSINESS_ID: ['The business identifier is not in the form HMRC expects.', 'contact_supplier'],
  FORMAT_STATUS: ['The status asked for is not one HMRC recognises.', 'contact_supplier'],
  RULE_TAX_YEAR_NOT_SUPPORTED: ['HMRC does not provide this for the tax year asked for.', 'nothing_held'],
  RULE_TAX_YEAR_RANGE_INVALID: ['The tax year asked for is not a single tax year.', 'contact_supplier'],
  RULE_DATE_RANGE_INVALID: ['The dates asked for are not a range HMRC accepts.', 'contact_supplier'],
  RULE_FROM_DATE_NOT_SUPPORTED: ['HMRC does not provide this from the date asked for.', 'contact_supplier'],
  RULE_TAX_YEAR_NOT_ENDED: ['The tax year has not ended yet.', 'try_later'],
  CLIENT_NOT_MTD_ENROLLED: ['This client is not signed up for Making Tax Digital for Income Tax.', 'nothing_held'],
  NO_OBLIGATIONS_FOUND: ['HMRC expects no quarterly updates from this client for the period.', 'nothing_held'],

  // ── Raised by the app, not by HMRC ───────────────────────────────────────
  NETWORK_ERROR: ['HMRC could not be reached from this PC.', 'try_later', 'Check the internet connection; the app will try again later.'],
  TIMEOUT: ['HMRC did not answer in time.', 'try_later'],
  UNEXPECTED_RESPONSE: ['HMRC sent an answer the app could not read.', 'contact_supplier']
}

/** The fallback by HTTP status, for a code missing from the list. */
function byStatus(code: string, status: number | null): HmrcErrorExplanation {
  const make = (sentence: string, action: HmrcErrorAction): HmrcErrorExplanation => ({ code, sentence, action, next: HMRC_ACTION_TEXT[action] })
  if (status === null) return make('HMRC could not be reached from this PC.', 'try_later')
  if (status === 401) return make('HMRC did not accept this connection’s sign-in.', 'reconnect')
  if (status === 403) return make('HMRC refused this request.', 'request_authorisation')
  if (status === 404) return make('HMRC holds nothing for this request.', 'nothing_held')
  if (status === 429) return make('HMRC is receiving too many requests just now.', 'try_later')
  if (status >= 500) return make('HMRC had a problem answering.', 'try_later')
  if (status >= 400) return make('HMRC could not accept the request.', 'contact_supplier')
  return make('HMRC sent an answer the app could not read.', 'contact_supplier')
}

/** True when the code is one of HMRC's documented codes (or the app's own). */
export const isKnownHmrcErrorCode = (code: string): boolean => Object.prototype.hasOwnProperty.call(HMRC_ERROR_CODES, code)

/**
 * The plain sentence and action for one of HMRC's codes. A code not on the
 * list (or none) falls back to the HTTP status; `status` null means there
 * was no answer at all.
 */
export function explainHmrcError(code: string | null | undefined, status: number | null = null): HmrcErrorExplanation {
  const c = (code ?? '').trim()
  if (c && isKnownHmrcErrorCode(c)) {
    const [sentence, action, next] = HMRC_ERROR_CODES[c]
    return { code: c, sentence, action, next: next ?? HMRC_ACTION_TEXT[action] }
  }
  return byStatus(c || (status === null ? 'NETWORK_ERROR' : `HTTP_${status}`), status)
}

/** The generic codes HMRC uses as the outer code when `errors[]` holds the specific ones. */
const GENERIC = new Set(['INVALID_REQUEST', 'BAD_REQUEST', 'INVALID_SUBMISSION'])

/**
 * The code that best explains an answer: the outer code, unless it is a
 * generic one and the first documented inner code says more.
 */
export function primaryHmrcErrorCode(code: string, inner: readonly { code: string }[] = []): string {
  if (!GENERIC.has(code)) return code
  return inner.find((e) => isKnownHmrcErrorCode(e.code))?.code ?? code
}
