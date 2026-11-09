/**
 * HMRC's Check a UK VAT number API, **version 2.0** (pinned in config.ts:
 * `Accept: application/vnd.hmrc.2.0+json`), for Release 1 (07 §25.1; C9.9,
 * P8.39). Two endpoints:
 *
 *   GET /organisations/vat/check-vat-number/lookup/{targetVrn}                 the name and address HMRC holds
 *   GET /organisations/vat/check-vat-number/lookup/{targetVrn}/{requesterVrn}  the same, with a `consultationNumber`
 *                                                                              that proves the check was made
 *
 * Both are application-restricted (07 §26.2 item 5): they go with the
 * client-credentials token, never a connection's, so the API log names no
 * connection. Every call goes through HmrcClient (P8.11), which adds the
 * fraud-prevention headers, applies the one retry policy and logs the path
 * template only: the two VAT numbers are path values, percent-encoded and
 * never logged.
 *
 * Either number is 9 or 12 digits (a 12-digit number is a VAT group's
 * branch); `GB`, spaces and dots are dropped first. An `XI` (Northern
 * Ireland) or `GD`/`HA` number is not one this API checks, and is refused
 * before anything is sent. The requester, for the verified check, is the
 * practice's own VAT number.
 *
 * HMRC's 404 `NOT_FOUND` is not an error: it means HMRC has no registration
 * for that number, and HMRC does not say why (never registered, deregistered
 * or mistyped), so the result states no cause. HMRC restricts the API to
 * traders' due diligence on VAT-registered businesses: it is called on a
 * person's action only; periodic checks wait for SDST (A4 g, C9.18).
 */
import { compactReference } from '@shared/domain/references'
import { HmrcCallError, type HmrcClient } from '../http/client'
import type { HmrcCallKind } from '../http/limiter'
import { VatAnswerError } from './vat'

export const LOOKUP_PATH = '/organisations/vat/check-vat-number/lookup/{targetVrn}'
export const VERIFIED_LOOKUP_PATH = '/organisations/vat/check-vat-number/lookup/{targetVrn}/{requesterVrn}'

/** The two forms of number the API takes: 9 digits, or 12 for a VAT group's branch. */
export const CHECKABLE_VRN = /^(\d{9}|\d{12})$/

/** What a person reads when HMRC has no registration for the number. No cause is stated: HMRC gives none. */
export const NOT_REGISTERED_SENTENCE = 'HMRC has no registration for that number.'

/** The part of HmrcClient this module uses. */
export type VatCheckClient = Pick<HmrcClient, 'call'>

export interface VatCheckOptions {
  /** The practice's own VAT number: asks HMRC for a `consultationNumber` proving the check. */
  requesterVrn?: string
  /** `interactive` when a person pressed *Check with HMRC* (the default). */
  kind?: HmrcCallKind
  userId?: number | null
  clientId?: number | null
  /** Gov-Test-Scenario; the sandbox only. */
  testScenario?: string
  signal?: AbortSignal
}

/** The address HMRC holds for the business, as HMRC gave it. */
export interface VatCheckAddress {
  /** `line1` to `line5`, the ones HMRC sent, in order. */
  lines: string[]
  postcode: string | null
  countryCode: string | null
}

/** HMRC's answer to a check. */
export type VatNumberCheck =
  | {
      registered: true
      /** The number HMRC checked, as HMRC gave it back. */
      vatNumber: string
      name: string
      address: VatCheckAddress
      /** The postcode, for comparing with the record and Companies House. */
      postcode: string | null
      /** HMRC's processing date and time, as HMRC gave it. */
      processingDate: string | null
      /** The proof of the check, for a verified check; null otherwise. */
      consultationNumber: string | null
      /** The requester's VAT number HMRC recorded, for a verified check; null otherwise. */
      requester: string | null
    }
  | {
      registered: false
      /** {@link NOT_REGISTERED_SENTENCE}: no cause, because HMRC states none. */
      detail: string
    }

/** What a refused check is about. */
export type VatCheckErrorMeaning = 'target-number' | 'requester-number' | 'requester-not-registered'

/** A check HMRC refused for a reason a person can fix: a malformed number, or a requester HMRC has no registration for. */
export class VatCheckError extends Error {
  readonly meaning: VatCheckErrorMeaning
  readonly code: string | null

  constructor(meaning: VatCheckErrorMeaning, message: string, cause?: HmrcCallError) {
    super(message)
    this.name = 'VatCheckError'
    this.meaning = meaning
    this.code = cause?.hmrc?.code ?? null
    if (cause) this.cause = cause
  }
}

/** The number in the form the API's path takes (9 or 12 digits), or null with nothing sent. */
export function checkableVrn(raw: string | null | undefined): string | null {
  const v = compactReference(raw ?? '').replace(/^GB/, '')
  return CHECKABLE_VRN.test(v) ? v : null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

const ADDRESS_LINES = ['line1', 'line2', 'line3', 'line4', 'line5'] as const

/** HMRC's 200 answer, or a VatAnswerError: a check half read must not look like a match. */
export function readVatCheck(raw: unknown): VatNumberCheck & { registered: true } {
  const b = obj(raw)
  const target = obj(b.target)
  const vatNumber = str(target.vatNumber)
  const name = str(target.name)
  if (vatNumber === null || name === null || target.address === undefined) throw new VatAnswerError('the VAT number check has no name, number or address')
  const a = obj(target.address)
  const address: VatCheckAddress = {
    lines: ADDRESS_LINES.map((k) => str(a[k])).filter((x): x is string => x !== null),
    postcode: str(a.postcode),
    countryCode: str(a.countryCode)
  }
  return {
    registered: true,
    vatNumber,
    name,
    address,
    postcode: address.postcode,
    processingDate: str(b.processingDate),
    consultationNumber: str(b.consultationNumber),
    requester: str(b.requester)
  }
}

/**
 * Checks a UK VAT number with HMRC: the name and postcode HMRC holds, and,
 * when the practice's own number is given as requester, the
 * `consultationNumber` that proves the check. HMRC's 404 is
 * `{ registered: false }`. A malformed number is refused before anything is
 * sent; HMRC's own refusals of a number become a VatCheckError; anything
 * else is the pipeline's HmrcCallError.
 */
export async function lookupVatNumber(client: VatCheckClient, vrn: string, o: VatCheckOptions = {}): Promise<VatNumberCheck> {
  const targetVrn = checkableVrn(vrn)
  if (targetVrn === null) throw new VatCheckError('target-number', 'A UK VAT number to check is 9 or 12 digits; the GB prefix is optional.')
  let requesterVrn: string | null = null
  if (o.requesterVrn !== undefined) {
    requesterVrn = checkableVrn(o.requesterVrn)
    if (requesterVrn === null) throw new VatCheckError('requester-number', 'The practice’s own VAT number is 9 or 12 digits; the GB prefix is optional.')
  }
  try {
    const r = await client.call({
      api: 'check-vat-number',
      method: 'GET',
      path: requesterVrn === null ? LOOKUP_PATH : VERIFIED_LOOKUP_PATH,
      params: requesterVrn === null ? { targetVrn } : { targetVrn, requesterVrn },
      kind: o.kind ?? 'interactive',
      userId: o.userId ?? null,
      clientId: o.clientId ?? null,
      testScenario: o.testScenario,
      signal: o.signal
    })
    if (r.nothingHeld) return { registered: false, detail: NOT_REGISTERED_SENTENCE }
    return readVatCheck(r.body)
  } catch (err) {
    if (err instanceof HmrcCallError && err.outcome === 'failed' && err.hmrc) {
      const { status, hmrcMessage } = err.hmrc
      // HMRC names which number it refused only in its message ("Invalid requesterVrn …", "requesterVrn does not match …").
      const aboutRequester = /requesterVrn/i.test(hmrcMessage)
      if (status === 403 && requesterVrn !== null) throw new VatCheckError('requester-not-registered', 'HMRC has no registration for the practice’s own VAT number. Check it in Settings.', err)
      if (status === 400) {
        throw aboutRequester
          ? new VatCheckError('requester-number', 'HMRC did not accept the practice’s own VAT number. Check it in Settings.', err)
          : new VatCheckError('target-number', 'HMRC did not accept that VAT number. Check the number and try again.', err)
      }
    }
    throw err
  }
}
