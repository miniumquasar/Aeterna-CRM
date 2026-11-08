/**
 * The fraud-prevention header set for one call (07 §26.4, §28 "a fraud
 * header cannot be collected"; OD-39; C7.9a, P8.9a).
 *
 * The connection method picks the set:
 *
 *   - `DESKTOP_APP_DIRECT`, anything a person starts (connect, refresh now,
 *     request authorisation, file, pay): the 14 headers of KB §C3;
 *   - `BATCH_PROCESS_DIRECT`, the background sync: the batch set of 11
 *     (no Multi-Factor, Screens or Window-Size).
 *
 * The values are collect.ts's (P8.8), so `Gov-Vendor-License-IDs` is
 * `aeterna-crm=<currentLicenceHash()>` and `Gov-Client-User-IDs` is
 * `os=<OS user>&aeterna-crm=<CRM user id>`, both percent-encoded.
 *
 * What a header with no value does depends on the environment. In the
 * **sandbox** it is left out and the call goes ahead. In **production** it
 * may be left out, or sent empty, only when it is on the list HMRC has
 * agreed in writing (the missing-data procedure); any other omission blocks
 * the call, and the caller (HmrcClient, P8.11) refuses a submission and
 * holds reads for the run. Every omission is reported, agreed or not, for
 * the API log and Diagnostics.
 */
import { currentLicenceHash } from '../../../licence/gate'
import type { HmrcEnvironment } from '../config'
import { collectHeaders, FRAUD_HEADERS, type CollectContext, type ConnectionMethod, type FraudHeader } from './collect'

/** The headers each connection method sends, in KB §C3's order. */
export const HEADERS_BY_METHOD: Readonly<Record<ConnectionMethod, readonly FraudHeader[]>> = {
  DESKTOP_APP_DIRECT: FRAUD_HEADERS,
  BATCH_PROCESS_DIRECT: FRAUD_HEADERS.filter(
    (h) => h !== 'Gov-Client-Multi-Factor' && h !== 'Gov-Client-Screens' && h !== 'Gov-Client-Window-Size'
  )
}

/** One omission HMRC has agreed in writing, and whether the header is then left out or sent empty. */
export interface AgreedOmission {
  header: FraudHeader
  send: 'omit' | 'empty'
}

/**
 * The omissions HMRC has agreed in writing for production. None yet: the
 * Multi-Factor and trial License-IDs requests go through the missing-data
 * procedure (A4 f; OD-33, OD-37), and an entry is added here only once HMRC
 * has agreed it.
 */
export const HMRC_AGREED_OMISSIONS: readonly AgreedOmission[] = []

/** What a submission says when the set is blocked (07 §26.4). */
export const HEADERS_BLOCKED_MESSAGE = 'A security detail HMRC requires could not be read on this PC'

/** A header that went without its value, and why; `agreed` only for production's agreed list. */
export interface Omission {
  header: FraudHeader
  reason: string
  /** How it went out: left out, or (an agreed omission that says so) sent empty. */
  sent: 'omitted' | 'empty'
  /** True when it is on HMRC's agreed list and the environment is production. */
  agreed: boolean
}

/** The headers for one call, the omissions, and whether the call may go ahead. */
export interface HeaderSet {
  method: ConnectionMethod
  environment: HmrcEnvironment
  /** Header name to value, ready to send; an agreed empty header is here with ''. */
  headers: Record<string, string>
  /** Every header that has no value, in KB §C3's order. */
  omissions: Omission[]
  /** True in production when a header has no value and isn't on the agreed list; the call must not be sent. */
  blocked: boolean
  /** The headers that block it (empty when not blocked). */
  blockedBy: FraudHeader[]
}

/** What one call's set needs. */
export interface HeaderSetInput extends Omit<CollectContext, 'licenceHash'> {
  environment: HmrcEnvironment
  /** Defaults to the licence gate's `currentLicenceHash()` (P8.9). */
  licenceHash?: () => string | null
  /** Defaults to HMRC_AGREED_OMISSIONS; only production reads it. */
  agreedOmissions?: readonly AgreedOmission[]
}

/**
 * Collects and builds the header set for the call's connection method, now
 * (call it immediately before each request). Never throws for a header that
 * can't be collected: that comes back as an omission, and in production as
 * `blocked` unless HMRC has agreed it.
 */
export async function buildHeaderSet(input: HeaderSetInput): Promise<HeaderSet> {
  const { environment, agreedOmissions = HMRC_AGREED_OMISSIONS, licenceHash = currentLicenceHash, ...rest } = input
  const collected = await collectHeaders(HEADERS_BY_METHOD[input.method], { ...rest, licenceHash })
  const agreed = new Map(agreedOmissions.map((a) => [a.header, a.send]))

  const headers: Record<string, string> = {}
  const omissions: Omission[] = []
  const blockedBy: FraudHeader[] = []
  for (const c of collected) {
    if ('value' in c) {
      headers[c.header] = c.value
      continue
    }
    const send = environment === 'production' ? agreed.get(c.header) : undefined
    if (send === 'empty') headers[c.header] = ''
    omissions.push({ header: c.header, reason: c.reason, sent: send === 'empty' ? 'empty' : 'omitted', agreed: send !== undefined })
    if (environment === 'production' && send === undefined) blockedBy.push(c.header)
  }
  return { method: input.method, environment, headers, omissions, blocked: blockedBy.length > 0, blockedBy }
}
