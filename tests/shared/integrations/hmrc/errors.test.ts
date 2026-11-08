/**
 * HMRC's error codes as a person reads them, and the `HmrcError` that
 * carries them (P8.7a; C7.7a; 07 §25.3 "error format", §28, §29.9 fault
 * injection). Every documented code gives one plain sentence and one
 * action; a code the list lacks falls back to the HTTP status, so nothing
 * is ever shown raw. Fixtures only: nothing reaches HMRC.
 */
import { describe, expect, it } from 'vitest'
import {
  HMRC_ACTION_TEXT,
  HMRC_ERROR_CODES,
  explainHmrcError,
  isKnownHmrcErrorCode,
  primaryHmrcErrorCode,
  type HmrcErrorAction
} from '@shared/domain/hmrc/errors'
import {
  CORRELATION_HEADER,
  HmrcError,
  hmrcErrorFromFailure,
  hmrcErrorFromResponse,
  hmrcUnexpectedResponse,
  parseHmrcErrorBody
} from '../../../../src/main/integrations/hmrc/http/errors'

const ACTIONS = Object.keys(HMRC_ACTION_TEXT) as HmrcErrorAction[]
const CODES = Object.keys(HMRC_ERROR_CODES)

/** A plain sentence: starts with a capital, ends with a full stop, one line, no developer jargon. */
function expectPlainSentence(s: string): void {
  expect(s.length).toBeGreaterThan(5)
  expect(s).toMatch(/^[A-Z]/)
  expect(s).toMatch(/\.$/)
  expect(s).not.toMatch(/\n/)
  expect(s).not.toMatch(/\b(?:HTTP|JSON|OAuth|endpoint|null|undefined|stack)\b/i)
  expect(s).not.toMatch(/\b[A-Z]{2,}_[A-Z_]+\b/)
}

function response(status: number, correlationId: string | null = null): { status: number; headers: { get(name: string): string | null } } {
  return { status, headers: { get: (name) => (name.toLowerCase() === CORRELATION_HEADER.toLowerCase() ? correlationId : null) } }
}

describe('the action sentences', () => {
  it('has one plain sentence for each action', () => {
    expect(ACTIONS.sort()).toEqual(
      ['check_record', 'check_settings', 'check_submission', 'contact_supplier', 'correct_submission', 'nothing_held', 'reconnect', 'request_authorisation', 'try_later'].sort()
    )
    for (const a of ACTIONS) expectPlainSentence(HMRC_ACTION_TEXT[a])
  })
})

describe('every documented code', () => {
  it.each(CODES)('%s gives its sentence and action', (code) => {
    const [sentence, action, own] = HMRC_ERROR_CODES[code]
    const e = explainHmrcError(code)
    expect(e.code).toBe(code)
    expect(e.sentence).toBe(sentence)
    expect(e.action).toBe(action)
    expect(ACTIONS).toContain(e.action)
    expect(e.next).toBe(own ?? HMRC_ACTION_TEXT[action])
    expectPlainSentence(e.sentence)
    expectPlainSentence(e.next)
    expect(isKnownHmrcErrorCode(code)).toBe(true)
  })

  it('gives the same explanation whatever the status, once the code is known', () => {
    for (const code of CODES) {
      const e = explainHmrcError(code)
      for (const status of [null, 400, 401, 403, 404, 429, 500, 503]) expect(explainHmrcError(code, status)).toEqual(e)
    }
  })

  it('reads a code with stray spaces as the code', () => {
    expect(explainHmrcError('  VRN_INVALID ')).toEqual(explainHmrcError('VRN_INVALID'))
  })

  it('covers the codes of each API the product calls', () => {
    const groups = {
      platform: ['INVALID_CREDENTIALS', 'MISSING_CREDENTIALS', 'UNAUTHORIZED', 'INVALID_SCOPE', 'RESOURCE_FORBIDDEN', 'CLIENT_OR_AGENT_NOT_AUTHORISED', 'ACCEPT_HEADER_INVALID', 'INVALID_REQUEST', 'MATCHING_RESOURCE_NOT_FOUND', 'NOT_FOUND', 'MESSAGE_THROTTLED_OUT', 'SERVER_ERROR', 'SERVICE_UNAVAILABLE', 'SCHEDULED_MAINTENANCE', 'RULE_INCORRECT_GOV_TEST_SCENARIO'],
      oauth: ['invalid_grant', 'invalid_client', 'invalid_request', 'invalid_scope', 'unauthorized_client', 'unsupported_grant_type', 'access_denied', 'server_error', 'temporarily_unavailable'],
      agentAuthorisation: ['AGENT_NOT_SUBSCRIBED', 'NO_PERMISSION_ON_AGENCY', 'CLIENT_ID_FORMAT_INVALID', 'CLIENT_REGISTRATION_NOT_FOUND', 'POSTCODE_DOES_NOT_MATCH', 'VAT_REG_DATE_DOES_NOT_MATCH', 'DUPLICATE_AUTHORISATION_REQUEST', 'ALREADY_AUTHORISED', 'RELATIONSHIP_NOT_FOUND', 'INVITATION_NOT_FOUND', 'INVALID_INVITATION_STATUS'],
      vat: ['VRN_INVALID', 'INVALID_DATE_FROM', 'INVALID_DATE_TO', 'INVALID_DATE_RANGE', 'INVALID_STATUS', 'PERIOD_KEY_INVALID', 'TAX_PERIOD_NOT_ENDED', 'DUPLICATE_SUBMISSION', 'NOT_FINALISED', 'INVALID_MONETARY_AMOUNT', 'VAT_TOTAL_VALUE', 'VAT_NET_VALUE', 'INSOLVENT_TRADER'],
      incomeTax: ['FORMAT_NINO', 'FORMAT_TAX_YEAR', 'RULE_TAX_YEAR_NOT_SUPPORTED', 'RULE_TAX_YEAR_RANGE_INVALID', 'CLIENT_NOT_MTD_ENROLLED', 'NO_OBLIGATIONS_FOUND'],
      local: ['NETWORK_ERROR', 'TIMEOUT', 'UNEXPECTED_RESPONSE']
    }
    for (const codes of Object.values(groups)) for (const code of codes) expect(isKnownHmrcErrorCode(code), code).toBe(true)
  })
})

describe('the actions §28 relies on', () => {
  it.each<[string, HmrcErrorAction]>([
    // Authority revoked, scope missing, application not subscribed: never "not authorised".
    ['invalid_grant', 'reconnect'],
    ['INVALID_CREDENTIALS', 'reconnect'],
    ['INVALID_SCOPE', 'reconnect'],
    ['RESOURCE_FORBIDDEN', 'contact_supplier'],
    // 429 and 5xx: the app tries again by itself.
    ['MESSAGE_THROTTLED_OUT', 'try_later'],
    ['SERVER_ERROR', 'try_later'],
    ['SERVICE_UNAVAILABLE', 'try_later'],
    ['SCHEDULED_MAINTENANCE', 'try_later'],
    // A client not authorised, and HMRC's sign-in cancelled.
    ['CLIENT_OR_AGENT_NOT_AUTHORISED', 'request_authorisation'],
    ['RELATIONSHIP_NOT_FOUND', 'request_authorisation'],
    ['access_denied', 'check_settings'],
    // A return HMRC may already hold.
    ['DUPLICATE_SUBMISSION', 'check_submission'],
    ['INSOLVENT_TRADER', 'nothing_held'],
    ['NOT_FOUND', 'nothing_held']
  ])('%s → %s', (code, action) => {
    expect(explainHmrcError(code).action).toBe(action)
  })

  it('says “HMRC sign-in was cancelled” for access_denied', () => {
    expect(explainHmrcError('access_denied').sentence).toBe('HMRC sign-in was cancelled.')
  })

  it('tells a person the app tries again in an hour after planned maintenance', () => {
    expect(explainHmrcError('SCHEDULED_MAINTENANCE').next).toMatch(/an hour/)
  })

  it('keeps the OAuth codes in HMRC’s lower case, apart from the API codes', () => {
    expect(isKnownHmrcErrorCode('invalid_scope')).toBe(true)
    expect(isKnownHmrcErrorCode('INVALID_SCOPE')).toBe(true)
    expect(explainHmrcError('invalid_scope').action).toBe('contact_supplier')
    expect(explainHmrcError('INVALID_SCOPE').action).toBe('reconnect')
    expect(isKnownHmrcErrorCode('Invalid_Grant')).toBe(false)
  })
})

describe('a code the list lacks falls back to the status', () => {
  it.each<[number | null, HmrcErrorAction]>([
    [null, 'try_later'],
    [401, 'reconnect'],
    [403, 'request_authorisation'],
    [404, 'nothing_held'],
    [429, 'try_later'],
    [500, 'try_later'],
    [502, 'try_later'],
    [503, 'try_later'],
    [400, 'contact_supplier'],
    [409, 'contact_supplier'],
    [422, 'contact_supplier'],
    [200, 'contact_supplier']
  ])('status %s → %s', (status, action) => {
    const e = explainHmrcError('SOMETHING_HMRC_ADDED_LATER', status)
    expect(e.code).toBe('SOMETHING_HMRC_ADDED_LATER')
    expect(e.action).toBe(action)
    expect(e.next).toBe(HMRC_ACTION_TEXT[action])
    expectPlainSentence(e.sentence)
    expect(e.sentence).not.toContain('SOMETHING_HMRC_ADDED_LATER')
  })

  it('names a missing code by the status, or as a network error when there was no answer', () => {
    expect(explainHmrcError('', 418).code).toBe('HTTP_418')
    expect(explainHmrcError(undefined, 500).code).toBe('HTTP_500')
    expect(explainHmrcError(null).code).toBe('NETWORK_ERROR')
    expect(explainHmrcError('   ', null).action).toBe('try_later')
  })

  it('never treats an inherited property name as a code', () => {
    for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
      expect(isKnownHmrcErrorCode(name)).toBe(false)
      expect(explainHmrcError(name, 400).action).toBe('contact_supplier')
    }
  })
})

describe('primaryHmrcErrorCode', () => {
  it('keeps a specific outer code', () => {
    expect(primaryHmrcErrorCode('VRN_INVALID', [{ code: 'INVALID_DATE_FROM' }])).toBe('VRN_INVALID')
  })

  it('looks past a generic outer code to the first documented inner one', () => {
    expect(primaryHmrcErrorCode('INVALID_REQUEST', [{ code: 'NOT_A_CODE' }, { code: 'VAT_TOTAL_VALUE' }, { code: 'VAT_NET_VALUE' }])).toBe('VAT_TOTAL_VALUE')
    expect(primaryHmrcErrorCode('BAD_REQUEST', [{ code: 'FORMAT_NINO' }])).toBe('FORMAT_NINO')
    expect(primaryHmrcErrorCode('INVALID_SUBMISSION', [{ code: 'INVALID_MONETARY_AMOUNT' }])).toBe('INVALID_MONETARY_AMOUNT')
  })

  it('keeps the generic code when no inner code is documented', () => {
    expect(primaryHmrcErrorCode('INVALID_REQUEST', [{ code: 'NOT_A_CODE' }])).toBe('INVALID_REQUEST')
    expect(primaryHmrcErrorCode('INVALID_REQUEST')).toBe('INVALID_REQUEST')
  })
})

describe('parseHmrcErrorBody', () => {
  it('reads HMRC’s documented format', () => {
    const body = parseHmrcErrorBody(
      JSON.stringify({
        code: 'INVALID_REQUEST',
        message: 'Invalid request',
        errors: [
          { code: 'VAT_TOTAL_VALUE', message: 'totalVatDue should be equal to vatDueSales + vatDueAcquisitions', path: '/totalVatDue' },
          { code: 'VAT_NET_VALUE', message: 'netVatDue should be the difference' }
        ]
      })
    )
    expect(body).toEqual({
      code: 'INVALID_REQUEST',
      message: 'Invalid request',
      errors: [
        { code: 'VAT_TOTAL_VALUE', message: 'totalVatDue should be equal to vatDueSales + vatDueAcquisitions', path: '/totalVatDue' },
        { code: 'VAT_NET_VALUE', message: 'netVatDue should be the difference' }
      ]
    })
  })

  it('takes the first inner code when there is no outer one', () => {
    expect(parseHmrcErrorBody(JSON.stringify({ errors: [{ code: 'FORMAT_NINO', message: 'bad' }] }))?.code).toBe('FORMAT_NINO')
  })

  it.each(['', 'not json', '<html>Bad gateway</html>', 'null', '[]', '"INVALID_VRN"', '{}', '{"message":"no code"}', '{"code":""}', '{"code":42}'])('gives null for %j', (raw) => {
    expect(parseHmrcErrorBody(raw)).toBeNull()
  })

  it('keeps only the code, message and path of each inner error, and drops malformed ones', () => {
    const body = parseHmrcErrorBody(
      JSON.stringify({
        code: 'INVALID_REQUEST',
        message: 'x',
        vrn: '123456789',
        errors: [{ code: 'VRN_INVALID', message: 'bad', vrn: '123456789', nino: 'AA123456A' }, null, 'text', { message: 'no code' }, { code: '' }, { code: 'FORMAT_NINO', path: '' }]
      })
    )
    expect(body).toEqual({ code: 'INVALID_REQUEST', message: 'x', errors: [{ code: 'VRN_INVALID', message: 'bad' }, { code: 'FORMAT_NINO', message: '' }] })
    expect(JSON.stringify(body)).not.toMatch(/123456789|AA123456A/)
  })

  it('caps the inner errors and the length of what it keeps', () => {
    const body = parseHmrcErrorBody(JSON.stringify({ code: 'C'.repeat(300), message: 'm'.repeat(2_000), errors: Array.from({ length: 80 }, (_, i) => ({ code: `E${i}`, message: 'x', path: '/'.repeat(500) })) }))
    expect(body?.code).toHaveLength(100)
    expect(body?.message).toHaveLength(500)
    expect(body?.errors).toHaveLength(50)
    expect(body?.errors[0].path).toHaveLength(200)
  })
})

describe('HmrcError', () => {
  it('carries HMRC’s code, message, errors, the status and the correlation id', () => {
    const raw = JSON.stringify({ code: 'INVALID_REQUEST', message: 'Invalid request', errors: [{ code: 'VAT_NET_VALUE', message: 'netVatDue wrong', path: '/netVatDue' }] })
    const e = hmrcErrorFromResponse(response(400, 'corr-123'), raw)
    expect(e).toBeInstanceOf(HmrcError)
    expect(e).toBeInstanceOf(Error)
    expect(e.name).toBe('HmrcError')
    expect(e.status).toBe(400)
    expect(e.code).toBe('INVALID_REQUEST')
    expect(e.hmrcMessage).toBe('Invalid request')
    expect(e.errors).toEqual([{ code: 'VAT_NET_VALUE', message: 'netVatDue wrong', path: '/netVatDue' }])
    expect(e.correlationId).toBe('corr-123')
    expect(e.codes).toEqual(['INVALID_REQUEST', 'VAT_NET_VALUE'])
    expect(e.has('VAT_NET_VALUE')).toBe(true)
    expect(e.has('VAT_TOTAL_VALUE')).toBe(false)
    expect(e.unreached).toBe(false)
  })

  it('reads as the mapper’s sentence and next step, never HMRC’s developer text', () => {
    const e = hmrcErrorFromResponse(response(400), JSON.stringify({ code: 'INVALID_REQUEST', message: 'Invalid request', errors: [{ code: 'VAT_TOTAL_VALUE', message: 'totalVatDue should be equal to vatDueSales + vatDueAcquisitions' }] }))
    const x = explainHmrcError('VAT_TOTAL_VALUE')
    expect(e.explanation).toEqual(x)
    expect(e.message).toBe(`${x.sentence} ${x.next}`)
    expect(e.message).not.toMatch(/totalVatDue|Invalid request/)
  })

  it.each(CODES)('explains %s as the mapper does', (code) => {
    const e = new HmrcError({ status: 400, code })
    expect(e.explanation).toEqual(explainHmrcError(code, 400))
    expect(e.message).toBe(`${e.explanation.sentence} ${e.explanation.next}`)
  })

  it('gives an error under HTTP_<status> when the body is not HMRC’s format, so the status decides', () => {
    const e = hmrcErrorFromResponse(response(502), '<html>Bad gateway</html>')
    expect(e.code).toBe('HTTP_502')
    expect(e.hmrcMessage).toBe('')
    expect(e.errors).toEqual([])
    expect(e.correlationId).toBeNull()
    expect(e.explanation.action).toBe('try_later')
  })

  it('gives try_later for a 429 with HMRC’s throttling code', () => {
    const e = hmrcErrorFromResponse(response(429), JSON.stringify({ code: 'MESSAGE_THROTTLED_OUT', message: 'The request for the API is throttled as you have exceeded your quota.' }))
    expect(e.code).toBe('MESSAGE_THROTTLED_OUT')
    expect(e.explanation.action).toBe('try_later')
  })

  it('gives reconnect for invalid_grant from the token endpoint', () => {
    const e = hmrcErrorFromResponse(response(400), JSON.stringify({ code: 'invalid_grant', message: 'Bad refresh token' }))
    expect(e.explanation.action).toBe('reconnect')
  })

  it('marks a timeout and a network failure as unreached', () => {
    const timeout = hmrcErrorFromFailure(new DOMException('timed out', 'TimeoutError'))
    expect(timeout.code).toBe('TIMEOUT')
    expect(timeout.status).toBeNull()
    expect(timeout.unreached).toBe(true)
    expect(timeout.explanation.action).toBe('try_later')

    const aborted = hmrcErrorFromFailure(new DOMException('aborted', 'AbortError'))
    expect(aborted.code).toBe('TIMEOUT')

    const cause = new TypeError('fetch failed')
    const network = hmrcErrorFromFailure(cause)
    expect(network.code).toBe('NETWORK_ERROR')
    expect(network.cause).toBe(cause)
    expect(network.unreached).toBe(true)
    expect(network.explanation.sentence).toBe('HMRC could not be reached from this PC.')

    expect(hmrcErrorFromFailure('a string').code).toBe('NETWORK_ERROR')
  })

  it('gives UNEXPECTED_RESPONSE for a 2xx it could not read', () => {
    const cause = new SyntaxError('Unexpected token')
    const e = hmrcUnexpectedResponse(200, 'corr-9', cause)
    expect(e.code).toBe('UNEXPECTED_RESPONSE')
    expect(e.status).toBe(200)
    expect(e.correlationId).toBe('corr-9')
    expect(e.cause).toBe(cause)
    expect(e.explanation.action).toBe('contact_supplier')
    expect(hmrcUnexpectedResponse(204).correlationId).toBeNull()
  })

  it('lists each code once', () => {
    const e = new HmrcError({ status: 400, code: 'INVALID_REQUEST', errors: [{ code: 'FORMAT_NINO', message: '' }, { code: 'FORMAT_NINO', message: '' }, { code: 'INVALID_REQUEST', message: '' }] })
    expect(e.codes).toEqual(['INVALID_REQUEST', 'FORMAT_NINO'])
    expect(e.explanation.code).toBe('FORMAT_NINO')
  })
})
