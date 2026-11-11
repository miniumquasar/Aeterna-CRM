/**
 * The notifications HMRC's integration raises (07 §30.6): `hmrc.deprecation`,
 * for partners, once per API version (C7.11a, P8.11a; §28 "An HMRC API
 * version is deprecated"), `hmrc.authorisationChanged`, for the client's
 * assignee (C8.6a, P8.26a; below), `hmrc.vatPrompt`, for the client's
 * assignee (C9.14a, P8.44a), `hmrc.insolvent`, for managers (C10.15,
 * P8.65n), and the sync's own (C10.11, P8.61; at the end):
 * `hmrc.reconnect`, `hmrc.syncFinished`, `hmrc.changesHeld`, `hmrc.stale`
 * and `hmrc.stillOpen`.
 *
 * HmrcClient captures HMRC's `Deprecation`, `Sunset` and `Link` headers on
 * every answer (§26.3) and hands them here. The first time a pinned version
 * is seen marked, partners are told; after that, whether or not the
 * notification was read or dealt with, the same version never raises another
 * (the release that moves to the new version pins a new one, which starts
 * afresh). Settings → HMRC's diagnostics shows the dates; the weekly sandbox
 * regression catches breaking changes.
 */
import { formatCivilDate, londonDateTime, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KIND_INFO, type DeadlineKind } from '@shared/domain/deadlines'
import { vatPrompts, type VatPrompt, type VatPromptLiability, type VatPromptObligation } from '@shared/domain/hmrc/hints'
import { completeSubject, notify } from '../../access/notify'
import type { Db } from '../../db/connection'
import type { HmrcConnectionsRow } from '../../db/schema.generated'
import type { HmrcAuthorisationApplied } from '../../references'
import type { AgentService, AgentType, InvitationStatus } from './apis/agent-authorisation'
import { HMRC_APIS, type HmrcApi, type HmrcEnvironment } from './config'
import { grantDaysLeft } from './connections'
import type { Staleness } from './sync/schedule'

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

// ── hmrc.vatPrompt (C9.14a, P8.44a; §30.6, KB §E6) ──────────────────────────
//
// HMRC's prompts (hints.ts: a return due with points at stake; a payment 3,
// 15 and 30 days late) go to the client's assignee, managers when nobody looks
// after the client, from what the record holds: the client's obligations,
// liabilities and penalties summary in one environment. It is meant to run for
// each client after the sync stores HMRC's answers (P8.58), and is safe to run
// as often as wanted, so the prompts follow HMRC's answers and the date.
//
// Each obligation (or liability) and case is told once: the dedupe key is the
// subject and the case, and a key already raised, even one read or dealt
// with, is never raised again. When a payment moves on to a later case, the
// earlier case's open notice is replaced by the new one (`expired`); when a
// subject has no prompt any more (the return was received, the VAT paid, the
// period no longer returned by HMRC), its open notice is marked dealt with.
// The words hold the client's name, dates and amounts only: never a VRN or a
// period key.

export const VAT_PROMPT_KIND = 'hmrc.vatPrompt'

/** The subject a prompt names: one obligation or liability of the client. */
export const vatPromptSubject = (environment: HmrcEnvironment, clientId: number, subject: VatPrompt['subject']): string =>
  `${VAT_PROMPT_KIND}:${environment}:${clientId}:${subject.kind}:${subject.id}`

/** The dedupe key: the subject and the case, so each is told once. */
export const vatPromptKey = (environment: HmrcEnvironment, clientId: number, prompt: Pick<VatPrompt, 'subject' | 'case'>): string =>
  `${vatPromptSubject(environment, clientId, prompt.subject)}:${prompt.case}`

/** The notification's words. */
export function vatPromptWords(prompt: VatPrompt, clientName: string, environment: HmrcEnvironment): { title: string; body: string; severity: 'warning' | 'danger' } {
  return {
    title: `${clientName}: ${prompt.title}`,
    body: `${prompt.body}${environment === 'sandbox' ? ' (Seen in the sandbox.)' : ''}`,
    severity: prompt.tone
  }
}

export interface VatPromptsRun {
  /** Notices raised this run. */
  raised: number
  /** Open notices closed because their subject has no prompt any more, or a later case replaced them. */
  closed: number
}

/**
 * Tells the client's assignee (managers when nobody looks after the client)
 * of each of HMRC's VAT prompts the record gives today (London), once per
 * obligation or liability and case. A second run for the same subject and
 * case raises nothing.
 */
export function notifyVatPrompts(db: Db, environment: HmrcEnvironment, clientId: number, now: Date = new Date()): VatPromptsRun {
  const run: VatPromptsRun = { raised: 0, closed: 0 }
  const client = db.prepare('SELECT name, assigned_to FROM clients WHERE id = ?').get(clientId) as { name: string; assigned_to: number | null } | undefined
  if (client === undefined) return run
  const obligations = db
    .prepare('SELECT id, period_start, period_end, due_date, status, gone_since FROM vat_obligations WHERE client_id = ? AND environment = ?')
    .all(clientId, environment) as Array<{ id: number; period_start: string; period_end: string; due_date: string; status: 'open' | 'fulfilled'; gone_since: string | null }>
  const liabilities = db
    .prepare('SELECT id, period_start, period_end, charge_type, outstanding_pence, due_date FROM vat_liabilities WHERE client_id = ? AND environment = ?')
    .all(clientId, environment) as Array<{ id: number; period_start: string | null; period_end: string | null; charge_type: string; outstanding_pence: number | null; due_date: string | null }>
  const penalties = db
    .prepare('SELECT active_points, inactive_points, threshold, charges_pence, lpp_posted_pence, lpp_estimated_pence FROM vat_penalties WHERE client_id = ? AND environment = ?')
    .get(clientId, environment) as
    | { active_points: number; inactive_points: number; threshold: number | null; charges_pence: number; lpp_posted_pence: number; lpp_estimated_pence: number }
    | undefined
  const prompts = vatPrompts({
    obligations: obligations.map(
      (o): VatPromptObligation => ({ id: o.id, periodStart: o.period_start, periodEnd: o.period_end, dueDate: o.due_date, status: o.status, goneSince: o.gone_since })
    ),
    liabilities: liabilities.map(
      (l): VatPromptLiability => ({ id: l.id, periodStart: l.period_start, periodEnd: l.period_end, chargeType: l.charge_type, outstandingPence: l.outstanding_pence, dueDate: l.due_date })
    ),
    penalties: penalties
      ? {
          activePoints: penalties.active_points,
          inactivePoints: penalties.inactive_points,
          threshold: penalties.threshold,
          chargesPence: penalties.charges_pence,
          lppPostedPence: penalties.lpp_posted_pence,
          lppEstimatedPence: penalties.lpp_estimated_pence
        }
      : null,
    today: todayInLondon(now)
  })

  const at = now.toISOString()
  const seen = db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?')
  // Open notices for this subject from another (earlier) case.
  const replace = db.prepare(
    "UPDATE notifications SET done_at = ?, done_reason = 'expired', updated_at = ? WHERE kind = ? AND subject_key = ? AND dedupe_key <> ? AND done_at IS NULL"
  )
  const who: { recipientId: number } | { audience: 'managers' } = client.assigned_to ? { recipientId: client.assigned_to } : { audience: 'managers' }
  const live = new Set<string>()
  db.transaction(() => {
    for (const prompt of prompts) {
      const subject = vatPromptSubject(environment, clientId, prompt.subject)
      const dedupeKey = vatPromptKey(environment, clientId, prompt)
      live.add(subject)
      if (seen.get(dedupeKey)) continue
      run.closed += replace.run(at, at, VAT_PROMPT_KIND, subject, dedupeKey).changes
      const words = vatPromptWords(prompt, client.name, environment)
      notify(
        db,
        {
          ...who,
          kind: VAT_PROMPT_KIND,
          severity: words.severity,
          title: words.title,
          body: words.body,
          subjectKey: subject,
          dedupeKey,
          clientId,
          route: 'clientFile',
          routeParams: { clientId, tab: 'hmrc' }
        },
        now
      )
      run.raised += 1
    }
    // A subject with no prompt any more: its open notice is dealt with.
    const open = db
      .prepare('SELECT DISTINCT subject_key FROM notifications WHERE kind = ? AND client_id = ? AND subject_key LIKE ? AND done_at IS NULL')
      .all(VAT_PROMPT_KIND, clientId, `${VAT_PROMPT_KIND}:${environment}:${clientId}:%`) as Array<{ subject_key: string }>
    for (const { subject_key } of open) if (!live.has(subject_key)) run.closed += completeSubject(db, subject_key, now)
  })()
  return run
}

// ── hmrc.insolvent (C10.15, P8.65n; §27.4) ──────────────────────────────────
//
// HMRC refusing a VAT client's obligations as an insolvent trader (403
// `RULE_INSOLVENT_TRADER`) raises a data issue on the client and keeps
// `insolvent` as the state of its `MTD-VAT` relationship (sync/service.ts's
// keepRefusal(), P8.65e, P8.65m). Managers are told too, once per client and
// state change: the dedupe key holds the state's `state_since`, which only
// moves when the state changes, so a client still insolvent at the next look
// (or the 30-day recheck) is not told again, and one insolvent again after an
// `ok` answer is. A 404 (no VAT record) is a data issue only and tells nobody.
// The words hold the client's name only: never a VRN, a period key or a body.

export const INSOLVENT_KIND = 'hmrc.insolvent'

/** The subject of a client's insolvent-trader notices. */
export const insolventSubject = (environment: HmrcEnvironment, clientId: number): string => `${INSOLVENT_KIND}:${environment}:${clientId}`

/** The notice's words (07 §27.4). */
export function insolventWords(clientName: string, environment: HmrcEnvironment): { title: string; body: string } {
  return {
    title: 'HMRC: insolvent trader',
    body: `${clientName}: HMRC refused this client's VAT obligations as an insolvent trader. Deadlines stay; an insolvency practitioner may now file.${environment === 'sandbox' ? ' (Seen in the sandbox.)' : ''}`
  }
}

/**
 * Tells managers that HMRC refused the client as an insolvent trader, once for
 * each time its `MTD-VAT` relationship turned `insolvent`. Does nothing when
 * no relationship of the client is insolvent, or the client does not exist.
 * Returns true when a notification was raised.
 */
export function notifyInsolvent(db: Db, environment: HmrcEnvironment, clientId: number, now: Date = new Date()): boolean {
  const client = db.prepare('SELECT name FROM clients WHERE id = ?').get(clientId) as { name: string } | undefined
  if (client === undefined) return false
  const state = db
    .prepare("SELECT max(state_since) AS since, count(*) AS n FROM hmrc_relationships WHERE environment = ? AND client_id = ? AND service = 'MTD-VAT' AND state = 'insolvent'")
    .get(environment, clientId) as { since: string | null; n: number }
  if (state.n === 0) return false
  const subject = insolventSubject(environment, clientId)
  const dedupeKey = `${subject}:${state.since ?? 'unknown'}`
  if (db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?').get(dedupeKey)) return false
  const words = insolventWords(client.name, environment)
  notify(
    db,
    {
      audience: 'managers',
      kind: INSOLVENT_KIND,
      severity: 'danger',
      title: words.title,
      body: words.body,
      subjectKey: subject,
      dedupeKey,
      clientId,
      route: 'clientFile',
      routeParams: { clientId, tab: 'hmrc' }
    },
    now
  )
  return true
}

// ── The sync's notices (C10.11, P8.61; §30.6, §29.8, §27.4, §28) ───────────
//
//   hmrc.reconnect     partners and managers (the `managers` audience), per
//                      connection: once per grant when it needs reconnecting
//                      (`invalid_grant`, the 18 months run out, a crash
//                      after a rotation); and once at each of 60, 30 and 7
//                      days before the grant ends, a later warning
//                      replacing the earlier one.
//   hmrc.syncFinished  managers, for each finished look (a completed one
//                      with no client due apart), deduped on its finish
//                      time, the newest replacing the one before: info when nothing changed (or changes
//                      without flags), warning with flags, a failed client
//                      or an interruption, danger when the look stopped or
//                      held changes (the §16.3 pattern).
//   hmrc.changesHeld   partners, when the breaker holds a look's changes, or
//                      one client's (its `hmrc:<clientId>:held:` issues), and
//                      when it holds a plan another trigger ran (a client
//                      edit, an import...; notifyHeldPlan, P8.61b), on the
//                      same client subject.
//   hmrc.stale         managers, at the §29.8 thresholds (schedule.ts's
//                      staleness()), at most once a London day.
//   hmrc.stillOpen     the client's assignee (managers when nobody looks
//                      after the client), once per deadline and case: when
//                      the planner's `hmrc_still_open` flag is open on a row
//                      filed here, and when an `adopt` or `rekey` step
//                      cleared a row's `historic` flag (notifyStillOpen,
//                      given the client's historic open rows from before
//                      the plan).
//
// Each alarm completes itself after the next good look: a completed look
// marks the stale, needs-reconnecting and look-held notices done (a cause
// still there raises a fresh alarm the next day), a client's held notice is
// done once nothing of it is held, a still-open notice once the flag is
// resolved or the row is no longer open, and the grant warnings once the
// grant is renewed or the connection removed. The words never hold a VRN, a
// NINO, a period key or a token.

export const RECONNECT_KIND = 'hmrc.reconnect'
export const SYNC_FINISHED_KIND = 'hmrc.syncFinished'
export const CHANGES_HELD_KIND = 'hmrc.changesHeld'
export const STALE_KIND = 'hmrc.stale'
export const STILL_OPEN_KIND = 'hmrc.stillOpen'

/** The grant warnings: days before the 18-month grant ends (§28, §29.8). */
export const GRANT_WARNING_DAYS = [60, 30, 7] as const

const SETTINGS_ROUTE = { route: 'settings', routeParams: { section: 'hmrc' } } as const

/** "09:05 on 9 Nov 2026", London time: the "as at {time}" of the words. */
export function asAtWords(at: Date | string): string {
  const t = londonDateTime(at)
  return `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')} on ${formatCivilDate(t.date)}`
}

const plural = (n: number, one: string, many: string = `${one}s`): string => `${n} ${n === 1 ? one : many}`
const raised = (db: Db, dedupeKey: string): boolean => db.prepare('SELECT 1 FROM notifications WHERE dedupe_key = ?').get(dedupeKey) !== undefined
const where = (environment: HmrcEnvironment): string => (environment === 'sandbox' ? ' (in the sandbox)' : '')

/** Marks done the open notices about `subject` raised under another dedupe key: a newer one replaces them. */
function replaceOthers(db: Db, kind: string, subject: string, dedupeKey: string, now: Date): number {
  const at = now.toISOString()
  return db
    .prepare("UPDATE notifications SET done_at = ?, done_reason = 'expired', updated_at = ? WHERE kind = ? AND subject_key = ? AND dedupe_key <> ? AND done_at IS NULL")
    .run(at, at, kind, subject, dedupeKey).changes
}

// ── hmrc.reconnect ──────────────────────────────────────────────────────────

/** The subject of a connection's needs-reconnecting notice. */
export const reconnectSubject = (environment: HmrcEnvironment, connectionId: number): string => `${RECONNECT_KIND}:${environment}:${connectionId}`
/** The subject of a connection's grant warnings. */
export const grantSubject = (environment: HmrcEnvironment, connectionId: number): string => `${reconnectSubject(environment, connectionId)}:grant`

/** The warning a grant with this many days left is due, or null (more than 60 left, or already ended). */
export function grantWarning(daysLeft: number): (typeof GRANT_WARNING_DAYS)[number] | null {
  if (daysLeft <= 0 || daysLeft > GRANT_WARNING_DAYS[0]) return null
  return daysLeft <= 7 ? 7 : daysLeft <= 30 ? 30 : 60
}

/** A connection as notifyReconnect reads it: its columns under their camelCase aliases, the status narrowed to its values. */
type ConnectionRow = {
  id: HmrcConnectionsRow['id']
  arn: HmrcConnectionsRow['arn']
  status: HmrcConnectionsRow['status'] & ('connected' | 'needs_reconnect' | 'disconnected')
  grantedAt: HmrcConnectionsRow['granted_at']
  grantExpiresAt: HmrcConnectionsRow['grant_expires_at']
}

export interface ReconnectRun {
  raised: number
  closed: number
}

/**
 * Tells partners and managers when a connection needs reconnecting (once per
 * grant) and when its grant ends in 60, 30 or 7 days (once per grant and
 * warning). With `goodLook`, a connection that works again has its
 * needs-reconnecting notice marked done. Safe to run as often as wanted.
 */
export function notifyReconnect(db: Db, environment: HmrcEnvironment, now: Date = new Date(), o: { goodLook?: boolean } = {}): ReconnectRun {
  const run: ReconnectRun = { raised: 0, closed: 0 }
  const rows = db
    .prepare('SELECT id, arn, status, granted_at AS grantedAt, grant_expires_at AS grantExpiresAt FROM hmrc_connections WHERE environment = ? ORDER BY id')
    .all(environment) as ConnectionRow[]
  db.transaction(() => {
    for (const c of rows) {
      const subject = reconnectSubject(environment, c.id)
      const grant = grantSubject(environment, c.id)
      if (c.status === 'disconnected') {
        run.closed += completeSubject(db, subject, now) + completeSubject(db, grant, now)
        continue
      }
      if (c.status === 'needs_reconnect') {
        const key = `${subject}:needs:${c.grantedAt}`
        if (!raised(db, key)) {
          notify(
            db,
            {
              audience: 'managers',
              kind: RECONNECT_KIND,
              severity: 'danger',
              title: 'Reconnect to HMRC',
              body: `HMRC no longer accepts AETERNA CRM’s connection for the agent services account ${c.arn}${where(environment)}: its authority ended or was withdrawn. Nothing is synced with HMRC until a partner reconnects in Settings → HMRC.`,
              subjectKey: subject,
              dedupeKey: key,
              ...SETTINGS_ROUTE
            },
            now
          )
          run.raised += 1
        }
        continue
      }
      if (o.goodLook) run.closed += completeSubject(db, subject, now)
      const days = grantDaysLeft(c, now)
      const warning = grantWarning(days)
      if (warning === null) {
        // Renewed (or not yet near its end): any warning about an earlier grant is dealt with.
        if (days > GRANT_WARNING_DAYS[0]) run.closed += completeSubject(db, grant, now)
        continue
      }
      const key = `${grant}:${c.grantExpiresAt}:${warning}`
      if (raised(db, key)) continue
      run.closed += replaceOthers(db, RECONNECT_KIND, grant, key, now)
      const ends = formatCivilDate(instantDate(c.grantExpiresAt))
      notify(
        db,
        {
          audience: 'managers',
          kind: RECONNECT_KIND,
          severity: warning === 7 ? 'danger' : 'warning',
          title: `HMRC authority ends on ${ends}`,
          body: `HMRC’s authority for the agent services account ${c.arn}${where(environment)} lasts 18 months and ends on ${ends}, in ${plural(days, 'day')}. A partner should reconnect in Settings → HMRC before then, or the sync stops.`,
          subjectKey: grant,
          dedupeKey: key,
          ...SETTINGS_ROUTE
        },
        now
      )
      run.raised += 1
    }
  })()
  return run
}

const instantDate = (iso: string): CivilDate => londonDateTime(iso).date

// ── hmrc.syncFinished and hmrc.changesHeld ──────────────────────────────────

interface FinishedRun {
  id: number
  environment: HmrcEnvironment
  trigger: string
  finishedAt: string | null
  outcome: string
  stopReason: string | null
  clientsDue: number
  clientsDone: number
  added: number
  closed: number
  moved: number
  superseded: number
  removed: number
  flagged: number
  held: number
}

/** Why a look stopped, in words. */
export const STOP_WORDS: Readonly<Record<string, string>> = {
  read_only: 'the licence turned read-only',
  lease_lost: 'this PC no longer holds the data folder’s lease',
  resumed: 'the computer woke from sleep',
  call_limit: 'it reached its 600 calls',
  time_limit: 'it reached its 60 minutes',
  needs_reconnect: 'the HMRC connection needs reconnecting',
  health_gate: 'the database check failed',
  error: 'something went wrong'
}

/** The subject of the environment's run-finished notices. */
export const syncFinishedSubject = (environment: HmrcEnvironment): string => `${SYNC_FINISHED_KIND}:${environment}`
/** The dedupe key: one notice per finish time. */
export const syncFinishedKey = (environment: HmrcEnvironment, finishedAt: string): string => `${syncFinishedSubject(environment)}:${finishedAt}`

/** The run-finished notice's words and severity, from the ledger's row and how many clients failed. */
export function syncFinishedWords(r: Omit<FinishedRun, 'id' | 'trigger' | 'finishedAt'>, failed: number): { title: string; body: string; severity: 'info' | 'warning' | 'danger' } {
  const changes = r.added + r.closed + r.moved + r.superseded + r.removed
  const parts = [
    r.added ? `${r.added} added` : null,
    r.closed ? `${r.closed} closed as received` : null,
    r.moved ? `${r.moved} moved` : null,
    r.superseded ? `${r.superseded} replaced` : null,
    r.removed ? `${r.removed} removed` : null,
    r.flagged ? `${r.flagged} need a look` : null,
    r.held ? `${r.held} held for a partner` : null,
    failed ? `${plural(failed, 'client')} not read` : null
  ].filter((p): p is string => p !== null)
  const line = `Synced ${r.clientsDone} of ${plural(r.clientsDue, 'client')}${where(r.environment)}${parts.length ? `; ${parts.join(', ')}` : '; nothing changed'}.`
  if (r.outcome === 'stopped') {
    return {
      title: 'The HMRC sync stopped',
      body: `The look at HMRC stopped because ${STOP_WORDS[r.stopReason ?? 'error'] ?? STOP_WORDS.error}. ${line} The clients not reached stay due for the next look.`,
      severity: 'danger'
    }
  }
  if (r.outcome === 'held' || r.held > 0) {
    return {
      title: 'The HMRC sync held changes for a partner',
      body: `${line} ${r.outcome === 'held' ? 'The look would have changed more deadlines than the breaker allows, so nothing changed for anyone' : 'Some changes were held by the breaker'}: a partner accepts or rejects them in Settings → HMRC.`,
      severity: 'danger'
    }
  }
  if (r.outcome === 'interrupted') {
    return { title: 'The HMRC sync was interrupted', body: `${line} The clients not reached stay due for the next look.`, severity: 'warning' }
  }
  const flags = r.flagged + failed
  return {
    title: `HMRC sync done: ${plural(r.clientsDone, 'client')}, ${plural(changes, 'change')}${flags ? `, ${flags} to look at` : ''}`,
    body: line,
    severity: flags > 0 ? 'warning' : 'info'
  }
}

/** The subject of a look's held notice. */
export const runHeldSubject = (environment: HmrcEnvironment, runId: number): string => `${CHANGES_HELD_KIND}:${environment}:run:${runId}`
/** The subject of a client's held notice. */
export const clientHeldSubject = (environment: HmrcEnvironment, clientId: number): string => `${CHANGES_HELD_KIND}:${environment}:client:${clientId}`

/** Whether any change to the client's deadlines is held for a partner (an open `hmrc:<clientId>:held:` issue). */
function clientHolds(db: Db, clientId: number): boolean {
  const prefix = `hmrc:${clientId}:held:`
  return (
    db.prepare("SELECT 1 FROM data_issues WHERE substr(dedupe_key, 1, ?) = ? AND status IN ('open', 'in_progress') LIMIT 1").get(prefix.length, prefix) !== undefined
  )
}

export interface SyncRunNotices {
  finished: boolean
  held: number
  closed: number
}

/** The store's code on a held run's results: the run breaker's steps held the look… */
export const RUN_HELD_STEPS_CODE = 'RUN_HELD_STEPS'
/** …or the per-client breaker held too large a share of the clients (P8.65q, P8.65w). */
export const RUN_HELD_CLIENTS_CODE = 'RUN_HELD_CLIENTS'

/**
 * The notices of one finished look: `hmrc.syncFinished` to managers (once per
 * finish time) and `hmrc.changesHeld` to partners when the breaker held the
 * look or a client's changes. A completed look marks the earlier looks' held
 * notices done; a client with nothing held any more has its held notice
 * marked done. A look still running, or not in the ledger, raises nothing.
 */
export function notifySyncRun(db: Db, runId: number, now: Date = new Date()): SyncRunNotices {
  const out: SyncRunNotices = { finished: false, held: 0, closed: 0 }
  const r = db
    .prepare(
      `SELECT id, environment, trigger_kind AS trigger, finished_at AS finishedAt, outcome, stop_reason AS stopReason, clients_due AS clientsDue,
         clients_done AS clientsDone, added, closed, moved, superseded, removed, flagged, held FROM hmrc_sync_runs WHERE id = ?`
    )
    .get(runId) as FinishedRun | undefined
  if (r === undefined || r.outcome === 'running' || r.finishedAt === null) return out
  // A completed look with no client due looked at nobody: the hourly tick tells no one.
  if (r.outcome === 'completed' && r.clientsDue === 0) return out
  const env = r.environment
  const results = db.prepare('SELECT client_id AS clientId, outcome, held, error_code AS errorCode FROM hmrc_sync_client_results WHERE run_id = ?').all(runId) as Array<{
    clientId: number
    outcome: string
    held: number
    errorCode: string | null
  }>
  const failed = results.filter((c) => c.outcome === 'failed').length
  db.transaction(() => {
    const key = syncFinishedKey(env, r.finishedAt!)
    if (!raised(db, key)) {
      const words = syncFinishedWords(r, failed)
      out.closed += replaceOthers(db, SYNC_FINISHED_KIND, syncFinishedSubject(env), key, now)
      notify(db, { audience: 'managers', kind: SYNC_FINISHED_KIND, severity: words.severity, title: words.title, body: words.body, subjectKey: syncFinishedSubject(env), dedupeKey: key, ...SETTINGS_ROUTE }, now)
      out.finished = true
    }

    if (r.outcome === 'completed') {
      // The next good look: the earlier looks' held notices are done.
      const open = db
        .prepare('SELECT DISTINCT subject_key AS s FROM notifications WHERE kind = ? AND subject_key LIKE ? AND done_at IS NULL')
        .all(CHANGES_HELD_KIND, `${CHANGES_HELD_KIND}:${env}:run:%`) as Array<{ s: string }>
      for (const { s } of open) if (s !== runHeldSubject(env, runId)) out.closed += completeSubject(db, s, now)
    }
    if (r.outcome === 'held') {
      const subject = runHeldSubject(env, runId)
      if (!raised(db, subject)) {
        const clients = results.filter((c) => c.outcome === 'held').length
        // The run records why on its held results (P8.65w): the clients' share, or the steps.
        const byClients = results.some((c) => c.outcome === 'held' && c.errorCode === RUN_HELD_CLIENTS_CODE)
        const why = byClients
          ? 'would have held changes for more clients than the breaker allows (over a fifth of the clients looked at, and at least 5)'
          : 'would have changed more deadlines than the breaker allows (over 100, or over a fifth of the open VAT returns)'
        notify(
          db,
          {
            audience: 'partners',
            kind: CHANGES_HELD_KIND,
            severity: 'danger',
            title: 'The HMRC sync held its changes for a partner',
            body: `The look at HMRC${where(env)} ${why}${clients ? ` for ${plural(clients, 'client')}` : ''}, so nothing changed for anyone. Accept or reject the changes in Settings → HMRC.`,
            subjectKey: subject,
            dedupeKey: subject,
            ...SETTINGS_ROUTE
          },
          now
        )
        out.held += 1
      }
    } else {
      for (const c of results) {
        if (c.held <= 0) continue
        const subject = clientHeldSubject(env, c.clientId)
        const key = `${subject}:run:${runId}`
        if (raised(db, key)) continue
        const client = db.prepare('SELECT name FROM clients WHERE id = ?').get(c.clientId) as { name: string } | undefined
        if (client === undefined) continue
        notify(
          db,
          {
            audience: 'partners',
            kind: CHANGES_HELD_KIND,
            severity: 'warning',
            title: `${client.name}: HMRC changes held for a partner`,
            body: `HMRC’s answers${where(env)} would make ${plural(c.held, 'change')} to ${client.name}’s deadlines that the breaker holds for a partner. Accept or reject them on the client’s deadlines; nothing else of the client’s waits.`,
            subjectKey: subject,
            dedupeKey: key,
            clientId: c.clientId,
            route: 'clientFile',
            routeParams: { clientId: c.clientId, tab: 'deadlines' }
          },
          now
        )
        out.held += 1
      }
    }
    // A client with nothing held any more: its held notice is done.
    const clients = db
      .prepare('SELECT DISTINCT client_id AS clientId, subject_key AS s FROM notifications WHERE kind = ? AND subject_key LIKE ? AND done_at IS NULL')
      .all(CHANGES_HELD_KIND, `${CHANGES_HELD_KIND}:${env}:client:%`) as Array<{ clientId: number | null; s: string }>
    for (const c of clients) if (c.clientId === null || !clientHolds(db, c.clientId)) out.closed += completeSubject(db, c.s, now)
  })()
  return out
}

// ── hmrc.changesHeld for a plan another trigger ran (§27.1, P8.61b) ─────────

/** What ran the rules when the breaker held a plan that is not the sync's, as a notice says it. */
export const HELD_TRIGGER_WORDS: Readonly<Record<string, string>> = {
  six_hourly_check: 'The six-hourly deadline check',
  client_change: 'A client edit',
  import: 'An import',
  feed_setting: 'A change to the HMRC feed setting',
  environment_switch: 'A switch of HMRC environment',
  parser_upgrade: 'An update to how HMRC’s answers are read',
  rules_bump: 'An update to the deadline rules'
}

/**
 * The notice of a plan the breaker held for a trigger that is not the sync
 * (recorded by the ledger's recordHeldPlan): `hmrc.changesHeld` to partners
 * on the client's held subject (the one notifySyncRun uses, so the next look
 * that finds nothing of the client's held completes it), once per run, with
 * the trigger in words and the client's deadlines as its target. Never
 * `hmrc.syncFinished`, which is a look's. A run of the sync's own, one not
 * held, or one not in the ledger raises nothing. Returns whether it raised.
 */
export function notifyHeldPlan(db: Db, runId: number, now: Date = new Date()): boolean {
  const r = db.prepare('SELECT environment, trigger_kind AS trigger, outcome FROM hmrc_sync_runs WHERE id = ?').get(runId) as
    | { environment: HmrcEnvironment; trigger: string; outcome: string }
    | undefined
  if (r === undefined || r.outcome !== 'held') return false
  const trigger = HELD_TRIGGER_WORDS[r.trigger]
  if (trigger === undefined) return false
  const results = db.prepare('SELECT client_id AS clientId, held FROM hmrc_sync_client_results WHERE run_id = ? AND held > 0 ORDER BY client_id').all(runId) as Array<{
    clientId: number
    held: number
  }>
  let raisedAny = false
  for (const c of results) {
    const subject = clientHeldSubject(r.environment, c.clientId)
    const key = `${subject}:run:${runId}`
    if (raised(db, key)) continue
    const client = db.prepare('SELECT name FROM clients WHERE id = ?').get(c.clientId) as { name: string } | undefined
    if (client === undefined) continue
    notify(
      db,
      {
        audience: 'partners',
        kind: CHANGES_HELD_KIND,
        severity: 'warning',
        title: `${client.name}: deadline changes held for a partner`,
        body: `${trigger} would make ${plural(c.held, 'change')} to ${client.name}’s deadlines that the breaker holds for a partner. Accept or reject them on the client’s deadlines.`,
        subjectKey: subject,
        dedupeKey: key,
        clientId: c.clientId,
        route: 'clientFile',
        routeParams: { clientId: c.clientId, tab: 'deadlines' }
      },
      now
    )
    raisedAny = true
  }
  return raisedAny
}

// ── hmrc.stale ──────────────────────────────────────────────────────────────

/** The subject of the environment's staleness alarm. */
export const staleSubject = (environment: HmrcEnvironment): string => `${STALE_KIND}:${environment}`

/** The alarm's words: each threshold crossed, in a sentence. */
export function staleWords(s: Staleness, environment: HmrcEnvironment): { title: string; body: string } {
  const why = [
    s.runStale
      ? s.lastCompletedAt
        ? `the last completed look was ${plural(s.runWorkingDays, 'working day')} ago (at ${asAtWords(s.lastCompletedAt)})`
        : `no look has completed in ${plural(s.runWorkingDays, 'working day')}`
      : null,
    s.manyAmber ? `${s.amber.length} of ${plural(s.fed, 'VAT client')} have not been synced for more than 2 working days` : null,
    s.needsReconnect ? 'the HMRC connection needs reconnecting' : null
  ].filter((w): w is string => w !== null)
  return {
    title: 'HMRC’s figures are out of date',
    body: `The HMRC sync is behind${where(environment)}: ${why.join('; ')}. Deadlines from HMRC may be out of date until a look completes; Settings → HMRC shows why.`
  }
}

/**
 * Tells managers when the sync is stale (§29.8: schedule.ts's staleness()),
 * at most once a London day, the day's notice replacing the day before's.
 * With `goodLook` the alarm is first marked done; a cause still there raises
 * it again the next day. Not stale: the open alarm is done. Returns whether
 * an alarm was raised.
 */
export function notifyStale(db: Db, environment: HmrcEnvironment, s: Staleness, now: Date = new Date(), o: { goodLook?: boolean } = {}): boolean {
  const subject = staleSubject(environment)
  if (o.goodLook || !s.stale) completeSubject(db, subject, now)
  if (!s.stale) return false
  const key = `${subject}:${todayInLondon(now)}`
  if (raised(db, key)) return false
  replaceOthers(db, STALE_KIND, subject, key, now)
  const words = staleWords(s, environment)
  notify(db, { audience: 'managers', kind: STALE_KIND, severity: 'warning', title: words.title, body: words.body, subjectKey: subject, dedupeKey: key, ...SETTINGS_ROUTE }, now)
  return true
}

// ── hmrc.stillOpen ──────────────────────────────────────────────────────────

/** The subject of a deadline's still-open notices. */
export const stillOpenSubject = (environment: HmrcEnvironment, clientId: number, deadlineId: number): string => `${STILL_OPEN_KIND}:${environment}:${clientId}:${deadlineId}`

/** Why a row is still open at HMRC: filed here past the grace, or brought back from history. */
export type StillOpenCase = 'filed' | 'back'

/** The client's open historic deadlines, read before its plan runs so notifyStillOpen() sees which it brought back. */
export function historicOpenDeadlines(db: Db, clientId: number): Set<number> {
  const rows = db.prepare("SELECT id FROM deadlines WHERE client_id = ? AND status = 'open' AND historic = 1").all(clientId) as Array<{ id: number }>
  return new Set(rows.map((r) => r.id))
}

/** The notice's words. */
export function stillOpenWords(c: StillOpenCase, clientName: string, d: { kind: DeadlineKind; periodEnd: CivilDate; doneOn: CivilDate | null }, at: Date, environment: HmrcEnvironment): { title: string; body: string } {
  const what = `${DEADLINE_KIND_INFO[d.kind]?.label ?? 'return'} for the period ending ${formatCivilDate(d.periodEnd)}`
  const asAt = `as at ${asAtWords(at)}${environment === 'sandbox' ? ', in the sandbox' : ''}`
  return c === 'filed'
    ? {
        title: `${clientName}: HMRC still shows a return outstanding`,
        body: `The ${what} is marked filed here${d.doneOn ? ` on ${formatCivilDate(d.doneOn)}` : ''}, but HMRC still shows it outstanding (${asAt}). Check the submission.`
      }
    : {
        title: `${clientName}: a return is back on the worklist`,
        body: `HMRC shows the ${what} outstanding (${asAt}), so it is back on the worklist from history.`
      }
}

export interface StillOpenRun {
  raised: number
  closed: number
}

/**
 * Tells the client's assignee (managers when nobody looks after the client)
 * of each row HMRC still shows open: one whose `hmrc_still_open` flag is
 * open, and one of `wasHistoric` (historicOpenDeadlines() before the plan)
 * that is open and no longer historic. Once per deadline and case; a notice
 * is done once its flag is resolved, or its row is no longer open.
 */
export function notifyStillOpen(db: Db, environment: HmrcEnvironment, clientId: number, wasHistoric: ReadonlySet<number> = new Set(), now: Date = new Date()): StillOpenRun {
  const run: StillOpenRun = { raised: 0, closed: 0 }
  const client = db.prepare('SELECT name, assigned_to FROM clients WHERE id = ?').get(clientId) as { name: string; assigned_to: number | null } | undefined
  if (client === undefined) return run
  const rows = db.prepare('SELECT id, kind, period_end AS periodEnd, status, historic, done_on AS doneOn FROM deadlines WHERE client_id = ?').all(clientId) as Array<{
    id: number
    kind: DeadlineKind
    periodEnd: CivilDate
    status: string
    historic: 0 | 1
    doneOn: CivilDate | null
  }>
  const byId = new Map(rows.map((r) => [r.id, r]))
  const prefix = `hmrc:${clientId}:hmrc_still_open:`
  const flagged = new Set(
    (
      db
        .prepare("SELECT dedupe_key AS k FROM data_issues WHERE substr(dedupe_key, 1, ?) = ? AND status IN ('open', 'in_progress')")
        .all(prefix.length, prefix) as Array<{ k: string }>
    )
      .map((i) => Number(i.k.slice(prefix.length)))
      .filter((id) => Number.isInteger(id) && id > 0)
  )
  const back = [...wasHistoric].filter((id) => {
    const r = byId.get(id)
    return r !== undefined && r.status === 'open' && r.historic === 0
  })
  const who: { recipientId: number } | { audience: 'managers' } = client.assigned_to ? { recipientId: client.assigned_to } : { audience: 'managers' }
  db.transaction(() => {
    const tell = (c: StillOpenCase, id: number): void => {
      const d = byId.get(id)
      if (d === undefined) return
      const subject = stillOpenSubject(environment, clientId, id)
      const key = `${subject}:${c}`
      if (raised(db, key)) return
      const words = stillOpenWords(c, client.name, d, now, environment)
      notify(
        db,
        {
          ...who,
          kind: STILL_OPEN_KIND,
          severity: 'warning',
          title: words.title,
          body: words.body,
          subjectKey: subject,
          dedupeKey: key,
          clientId,
          route: 'clientFile',
          routeParams: { clientId, tab: 'deadlines' }
        },
        now
      )
      run.raised += 1
    }
    for (const id of flagged) tell('filed', id)
    for (const id of back) tell('back', id)
    // A notice whose cause went: the flag resolved (a filed row) or the row no longer open (one brought back).
    const open = db
      .prepare('SELECT DISTINCT subject_key AS s, dedupe_key AS k FROM notifications WHERE kind = ? AND subject_key LIKE ? AND done_at IS NULL')
      .all(STILL_OPEN_KIND, `${STILL_OPEN_KIND}:${environment}:${clientId}:%`) as Array<{ s: string; k: string }>
    for (const { s, k } of open) {
      const id = Number(s.slice(s.lastIndexOf(':') + 1))
      const d = byId.get(id)
      const done = k.endsWith(':filed') ? !flagged.has(id) : d === undefined || d.status !== 'open'
      if (done) run.closed += completeSubject(db, s, now)
    }
  })()
  return run
}

// ── After each look ─────────────────────────────────────────────────────────

/**
 * Everything the sync tells people after a look ends, refused looks
 * included (`runId` null): the look's own notices (notifySyncRun), the
 * connections' (notifyReconnect) and the staleness alarm (notifyStale, with
 * schedule.ts's staleness() worked out by the caller after the look). A
 * completed look is the good look the alarms wait for.
 */
export function notifyLookEnded(db: Db, environment: HmrcEnvironment, runId: number | null, stale: Staleness, now: Date = new Date()): void {
  const outcome =
    runId === null ? null : ((db.prepare('SELECT outcome FROM hmrc_sync_runs WHERE id = ?').get(runId) as { outcome: string } | undefined)?.outcome ?? null)
  const goodLook = outcome === 'completed'
  if (runId !== null) notifySyncRun(db, runId, now)
  notifyReconnect(db, environment, now, { goodLook })
  notifyStale(db, environment, stale, now, { goodLook })
}
