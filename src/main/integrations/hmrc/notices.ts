/**
 * The notifications HMRC's integration raises (07 §30.6). This task adds the
 * first: `hmrc.deprecation`, for partners, once per API version (C7.11a,
 * P8.11a; §28 "An HMRC API version is deprecated").
 *
 * HmrcClient captures HMRC's `Deprecation`, `Sunset` and `Link` headers on
 * every answer (§26.3) and hands them here. The first time a pinned version
 * is seen marked, partners are told; after that, whether or not the
 * notification was read or dealt with, the same version never raises another
 * (the release that moves to the new version pins a new one, which starts
 * afresh). Settings → HMRC's diagnostics shows the dates; the weekly sandbox
 * regression catches breaking changes.
 */
import { formatCivilDate } from '@shared/domain/dates'
import { notify } from '../../access/notify'
import type { Db } from '../../db/connection'
import { HMRC_APIS, type HmrcApi, type HmrcEnvironment } from './config'

export const DEPRECATION_KIND = 'hmrc.deprecation'

/** How a notification names each API. */
export const HMRC_API_NAMES: Readonly<Record<HmrcApi, string>> = {
  'agent-authorisation': 'Agent Authorisation',
  vat: 'VAT (MTD)',
  'check-vat-number': 'Check a UK VAT number',
  'initiate-payment': 'Initiate payment',
  hello: 'Hello World',
  'create-test-user': 'Create Test User',
  'test-fraud-prevention-headers': 'Test Fraud Prevention Headers',
  'agent-authorisation-test-support': 'Agent Authorisation Test Support',
  'self-assessment-individual-details': 'Self Assessment Individual Details',
  'business-details': 'Business Details (MTD)',
  obligations: 'Obligations (MTD)',
  'individual-calculations': 'Individual Calculations (MTD)',
  'self-assessment-accounts': 'Self Assessment Accounts',
  'business-income-source-summary': 'Business Income Source Summary (MTD)',
  'self-assessment-test-support': 'Self Assessment Test Support (MTD)'
}

/** What HMRC said about an API version on one answer: the headers as sent. */
export interface DeprecationSeen {
  api: HmrcApi
  environment: HmrcEnvironment
  deprecation: string | null
  sunset: string | null
  link: string | null
}

/** The subject (and dedupe key) of the one notification for that API's pinned version. */
export const deprecationKey = (api: HmrcApi, version: string = HMRC_APIS[api].version): string => `${DEPRECATION_KIND}:${api}:${version}`

/**
 * A header's date as a civil date, or null. `Sunset` is an HTTP date
 * (RFC 8594); `Deprecation` is `@<epoch seconds>` (RFC 9745), an HTTP date in
 * HMRC's older answers, or just `true`.
 */
export function headerDate(value: string | null): string | null {
  const v = value?.trim()
  if (!v || v.toLowerCase() === 'true') return null
  const ms = /^@-?\d+$/.test(v) ? Number(v.slice(1)) * 1000 : Date.parse(v)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString().slice(0, 10)
}

/** The notification's words for what HMRC said. */
export function deprecationWords(seen: DeprecationSeen): { title: string; body: string } {
  const name = HMRC_API_NAMES[seen.api]
  const version = HMRC_APIS[seen.api].version
  const from = headerDate(seen.deprecation)
  const ends = headerDate(seen.sunset)
  const marked = from ? `HMRC has marked version ${version} of its ${name} API as deprecated from ${formatCivilDate(from)}` : `HMRC has marked version ${version} of its ${name} API as deprecated`
  const sunset = ends ? `; it stops working on ${formatCivilDate(ends)}` : ''
  const where = seen.environment === 'sandbox' ? ' (seen in the sandbox)' : ''
  return {
    title: ends ? `HMRC retires ${name} API ${version} on ${formatCivilDate(ends)}` : `HMRC is retiring ${name} API ${version}`,
    body: `${marked}${sunset}${where}. AETERNA CRM needs an update that moves to the new version before ${ends ? 'then' : 'HMRC withdraws it'}: ask Bitopi for it. Settings → HMRC shows the details.`
  }
}

/**
 * Tells partners that an API version is deprecated, the first time HMRC's
 * headers say so. Returns true when a notification was raised, false when
 * the answer carried neither header or this version was already announced.
 */
export function notifyDeprecation(db: Db, seen: DeprecationSeen, now: Date = new Date()): boolean {
  if (!seen.deprecation?.trim() && !seen.sunset?.trim()) return false
  const key = deprecationKey(seen.api)
  // Once per version: a notification already dealt with is not raised again (notify() would raise it afresh).
  if (db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?').get(key)) return false
  const words = deprecationWords(seen)
  notify(
    db,
    {
      audience: 'partners',
      kind: DEPRECATION_KIND,
      severity: 'warning',
      title: words.title,
      body: words.body,
      subjectKey: key,
      dedupeKey: key,
      route: 'settings',
      routeParams: { section: 'hmrc' }
    },
    now
  )
  return true
}
