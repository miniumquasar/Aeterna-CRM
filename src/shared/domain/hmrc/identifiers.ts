/**
 * The identifiers HMRC's APIs take in a request path (07 §26.1 pure rules,
 * §27.3 "A VRN or NINO"; C9.7). Only the VRN for the VAT (MTD) API is here
 * so far.
 *
 * VAT (MTD) 1.0 takes a VRN of exactly nine digits in its paths
 * (`/organisations/vat/{vrn}/…`). The client record may hold the number in
 * any form `checkVatNumber` (src/shared/domain/references.ts) accepts:
 * `GB` and nine digits, a 12-digit branch number of a VAT group, an `XI`
 * (Northern Ireland) number, or a `GD`/`HA` number for a government
 * department or health authority. Only the first is sent: `GB` is stripped
 * and the nine digits go in the path. The other forms are not sent (HMRC's
 * behaviour for them is unverified) and give the relationship state
 * `invalid_identifier`; a blank number gives `missing_identifier`.
 *
 * The check digits are reported, not enforced: the record keeps a number
 * that fails them (with a data issue), sandbox test VRNs need not pass
 * them, and HMRC, which answers `VRN_INVALID` or `NOT_FOUND`, is the
 * authority. A VRN is never logged (07 §27.3); nothing here logs.
 *
 * Pure: no Node or browser APIs, no network.
 */
import { compactReference, vatChecksumOk } from '../references'

/** Nine digits: the only form the VAT (MTD) API's paths take. */
export const MTD_VRN = /^\d{9}$/

/** Why a client's VAT number can't be sent to the VAT (MTD) API; the names are the relationship states'. */
export type VrnProblem = 'missing_identifier' | 'invalid_identifier'

export type MtdVrnResult =
  | {
      ok: true
      /** The nine digits, for the request path. */
      vrn: string
      /** Whether the nine digits pass the VAT check-digit test (97 or 97-55). Shown as a warning, never a refusal. */
      checkDigitsOk: boolean
    }
  | { ok: false; state: VrnProblem; reason: string }

const refuse = (state: VrnProblem, reason: string): MtdVrnResult => ({ ok: false, state, reason })

/**
 * The VRN to put in a VAT (MTD) path, from the client's VAT number as
 * stored or typed: 'GB 123 4567 82', 'gb123456782' and '123456782' all give
 * '123456782'. An `XI` number, a 12-digit group branch number and a `GD` or
 * `HA` number give `invalid_identifier`; a blank one `missing_identifier`.
 */
export function vrnForMtd(raw: string | null | undefined): MtdVrnResult {
  const v = compactReference(raw ?? '')
  if (v === '' || v === 'GB') return refuse('missing_identifier', 'The client has no VAT number on their record.')
  if (v.startsWith('XI')) {
    return refuse('invalid_identifier', 'A Northern Ireland (XI) VAT number is not sent to HMRC’s Making Tax Digital for VAT service.')
  }
  const body = v.replace(/^GB/, '')
  if (/^(GD|HA)\d{3}$/.test(body)) {
    return refuse('invalid_identifier', 'A government department or health authority VAT number is not sent to HMRC’s Making Tax Digital for VAT service.')
  }
  if (/^\d{12}$/.test(body)) {
    return refuse('invalid_identifier', 'A 12-digit VAT group branch number is not sent to HMRC; use the group’s 9-digit VAT number.')
  }
  if (!MTD_VRN.test(body)) return refuse('invalid_identifier', 'A UK VAT number is 9 digits; the GB prefix is optional.')
  return { ok: true, vrn: body, checkDigitsOk: vatChecksumOk(body) }
}

/** True for a value already in the path's form: exactly nine digits. */
export const isMtdVrn = (value: string): boolean => MTD_VRN.test(value)
