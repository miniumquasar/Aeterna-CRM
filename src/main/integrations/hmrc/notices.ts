/**
 * The notifications HMRC's integration raises (07 §30.6): `hmrc.deprecation`,
 * for partners, once per API version (C7.11a, P8.11a; §28 "An HMRC API
 * version is deprecated"), and `hmrc.authorisationChanged`, for the client's
 * assignee (C8.6a, P8.26a; below).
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
import type { HmrcAuthorisationApplied } from '../../references'
import type { AgentService, AgentType, InvitationStatus } from './apis/agent-authorisation'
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

// ── hmrc.authorisationChanged (C8.6a, P8.26a; §30.6) ────────────────────────
//
// The client's assignee is told when a request is accepted, rejected or
// runs out, and when HMRC no longer shows the practice as authorised (the
// relationship check maps it onto references' record and the record moves
// from active to removed). relationships.ts finds the change, both when it
// polls the requests and when it checks the relationship; an unchanged state
// raises nothing. Nobody looks after the client: managers are told, as with
// references' overdue requests. The words hold the client's name and the
// service only: never a VRN, a NINO, a postcode or a token.

export const AUTHORISATION_CHANGED_KIND = 'hmrc.authorisationChanged'

/** What happened: a request answered or run out, or an authorisation lost. */
export type AuthorisationChange = 'accepted' | 'rejected' | 'expired' | 'lost'

/** A request status change that tells the assignee, or null for one that doesn't (or no change). */
export function requestChange(before: InvitationStatus | null, after: InvitationStatus): AuthorisationChange | null {
  if (before === after) return null
  return after === 'accepted' || after === 'rejected' || after === 'expired' ? after : null
}

/** What references' record of a relationship check says: lost when an active authorisation became removed. */
export function relationshipChange(applied: Pick<HmrcAuthorisationApplied, 'before' | 'after' | 'changed'>): AuthorisationChange | null {
  return applied.changed && applied.before === 'active' && applied.after === 'removed' ? 'lost' : null
}

export interface AuthorisationChanged {
  environment: HmrcEnvironment
  clientId: number
  service: AgentService
  /** Null when HMRC said neither main nor supporting (Income Tax only). */
  agentType: AgentType | null
  change: AuthorisationChange
  /** What makes this event one of its own: the stored request's id, or the time of the check. */
  eventKey: string
  /** The request's expiry, for an expired request. */
  expiresOn?: string | null
}

/** How a notification names a service. */
export function serviceWords(service: AgentService, agentType: AgentType | null): string {
  if (service === 'MTD-VAT') return 'VAT'
  if (agentType === 'supporting') return 'Income Tax (supporting agent)'
  if (agentType === 'main') return 'Income Tax (main agent)'
  return 'Income Tax'
}

/** The subject the notification names: the client's authorisation for the service. */
export const authorisationChangedSubject = (e: Pick<AuthorisationChanged, 'environment' | 'clientId' | 'service' | 'agentType'>): string =>
  `${AUTHORISATION_CHANGED_KIND}:${e.environment}:${e.clientId}:${e.service}:${e.agentType ?? 'any'}`

/** The notification's words. */
export function authorisationChangedWords(e: AuthorisationChanged, clientName: string): { title: string; body: string; severity: 'success' | 'warning' } {
  const service = serviceWords(e.service, e.agentType)
  const where = e.environment === 'sandbox' ? ' (in the sandbox)' : ''
  switch (e.change) {
    case 'accepted':
      return {
        title: `${clientName}: ${service} authorisation accepted`,
        body: `${clientName} accepted the practice's ${service} authorisation request${where}, so HMRC now lets the practice act for them. The client's References tab shows it as active.`,
        severity: 'success'
      }
    case 'rejected':
      return {
        title: `${clientName}: ${service} authorisation turned down`,
        body: `${clientName} turned down the practice's ${service} authorisation request${where}. Talk to the client, then send a new request if they still want the practice to act for them.`,
        severity: 'warning'
      }
    case 'expired':
      return {
        title: `${clientName}: ${service} authorisation request ran out`,
        body: `The ${service} authorisation request to ${clientName}${where} ran out${e.expiresOn ? ` on ${formatCivilDate(e.expiresOn)}` : ''} without an answer. Send a new request if the practice still needs to act for them.`,
        severity: 'warning'
      }
    case 'lost':
      return {
        title: `${clientName}: ${service} authorisation lost`,
        body: `HMRC no longer shows the practice as authorised for ${clientName}'s ${service}${where}. Ask the client whether they removed it or appointed another agent, and request authorisation again if the practice still acts for them.`,
        severity: 'warning'
      }
  }
}

/**
 * Tells the client's assignee (managers when nobody looks after the client)
 * that an authorisation changed. Raised once per event: the same event seen
 * again raises nothing. Returns true when a notification was raised.
 */
export function notifyAuthorisationChanged(db: Db, e: AuthorisationChanged, now: Date = new Date()): boolean {
  const client = db.prepare('SELECT name, assigned_to FROM clients WHERE id = ?').get(e.clientId) as { name: string; assigned_to: number | null } | undefined
  if (client === undefined) return false
  const subject = authorisationChangedSubject(e)
  const dedupeKey = `${subject}:${e.change}:${e.eventKey}`
  if (db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?').get(dedupeKey)) return false
  const words = authorisationChangedWords(e, client.name)
  const who: { recipientId: number } | { audience: 'managers' } = client.assigned_to ? { recipientId: client.assigned_to } : { audience: 'managers' }
  notify(
    db,
    {
      ...who,
      kind: AUTHORISATION_CHANGED_KIND,
      severity: words.severity,
      title: words.title,
      body: words.body,
      subjectKey: subject,
      dedupeKey,
      clientId: e.clientId,
      route: 'clientFile',
      routeParams: { clientId: e.clientId, tab: 'references' }
    },
    now
  )
  return true
}
