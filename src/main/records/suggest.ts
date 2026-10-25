/**
 * Which message to send a client now, and why — worked out from the client's
 * own records, so the reason can be checked and is the same every time:
 *
 *   1. a filing overdue (the open-deadline list)          overdue_alert
 *   2. fees overdue (the receivables, as every screen)    payment_reminder
 *   3. a deadline due in the next 45 days, soonest first  sa_reminder, ct_reminder, vat_reminder, document_request
 *   4. information still missing from the client's file   document_request
 *   5. a new client with no welcome letter sent yet       welcome_letter
 *
 * Only templates the practice has are suggested; null when nothing stands out.
 * Staff ask about their own clients only.
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { ObligationType, OpenDeadline, TemplateSuggestion } from '../../shared/types'
import { OBLIGATION_LABELS } from '../../shared/types'
import { formatPence } from '../../shared/money'
import { clientForActor, refArg, type Actor } from '../access/policy'
import { localDate } from './common'
import { openDeadlines } from './deadlines'
import { clientReceivables } from './receivables'
import { listTemplates } from './templates'

/** The reminder that suits a deadline coming up; none for the ones that need no message. */
const REMINDER: Readonly<Partial<Record<ObligationType, string>>> = {
  self_assessment: 'sa_reminder',
  ct600: 'ct_reminder',
  ct_payment: 'ct_reminder',
  annual_accounts: 'ct_reminder',
  vat_return: 'vat_reminder',
  p11d: 'document_request'
}

const SOON_DAYS = 45

const shortDate = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
/** As letters write it: "7 October 2026". */
const letterDate = (iso: string): string =>
  new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const days = (n: number): string => `${n} day${n === 1 ? '' : 's'}`
const label = (o: ObligationType): string => OBLIGATION_LABELS[o] ?? o

/** What a reminder's placeholders can be filled with, from the deadline itself. */
function reminderValues(d: OpenDeadline): Record<string, string> {
  const values: Record<string, string> = { deadline_date: letterDate(d.due_date) }
  const periodEnd = d.period_end && /^\d{4}-\d{2}-\d{2}/.test(d.period_end) ? d.period_end : null
  if (d.obligation === 'vat_return' && periodEnd) values.vat_period = letterDate(periodEnd)
  if (d.obligation === 'self_assessment') {
    // The templates say "the tax year ending 5 April {tax_year}": the year it ends.
    const ends = periodEnd ? periodEnd.slice(0, 4) : /^\d{4}-(\d{2})$/.exec(d.tax_year ?? '')?.[1]
    if (ends) values.tax_year = ends.length === 2 ? `20${ends}` : ends
  }
  if (d.obligation === 'p11d') {
    values.service_description = 'P11D return'
    if (d.tax_year) values.tax_period = d.tax_year
  }
  return values
}

export function suggestTemplate(db: Database, actor: Actor, clientRef: unknown, today: string = localDate()): TemplateSuggestion | null {
  const client = clientForActor(db, refArg(clientRef), actor)
  const ref = client.ref as string
  const templates = new Map<string, string>()
  // The practice's templates, with the client's own versions taking their place.
  for (const t of listTemplates(db, actor, ref)) if (!templates.has(t.template_key) || t.client_ref) templates.set(t.template_key, t.label)
  const pick = (key: string, reason: string, values: Record<string, string> = {}): TemplateSuggestion | null => {
    const name = templates.get(key)
    return name ? { templateKey: key, label: name, reason, values } : null
  }

  const deadlines = openDeadlines(db, actor, { withinDays: SOON_DAYS }, today).filter((d) => d.client_ref === ref)

  // 1. Overdue filings, the longest overdue first.
  const overdue = deadlines.filter((d) => d.days < 0).sort((a, b) => a.days - b.days)
  if (overdue.length) {
    const d = overdue[0]
    const more = overdue.length > 1 ? ` ${overdue.length - 1} other deadline${overdue.length === 2 ? ' is' : 's are'} overdue too.` : ''
    const s = pick('overdue_alert', `${label(d.obligation)} was due ${days(-d.days)} ago (${shortDate(d.due_date)}).${more}`, {
      filing_type: label(d.obligation),
      deadline_date: letterDate(d.due_date),
      days_overdue: String(-d.days)
    })
    if (s) return s
  }

  // 2. Fees overdue.
  const ar = clientReceivables(db, actor, ref)
  if (ar.overdue_pence > 0) {
    const s = pick('payment_reminder', `${formatPence(ar.overdue_pence)} of fees is overdue on ${ar.overdue_invoices} invoice${ar.overdue_invoices === 1 ? '' : 's'}.`, {
      amount_overdue: formatPence(ar.overdue_pence),
      amount_owed: formatPence(ar.outstanding_pence)
    })
    if (s) return s
  }

  // 3. The next deadline that a reminder suits.
  for (const d of deadlines.filter((x) => x.days >= 0)) {
    const key = REMINDER[d.obligation]
    if (!key) continue
    const when = d.days === 0 ? 'today' : `in ${days(d.days)} (${shortDate(d.due_date)})`
    const s = pick(key, `${label(d.obligation)} is due ${when}.`, reminderValues(d))
    if (s) return s
  }

  // 4. Information still missing from the client's file.
  const missing = db.prepare("SELECT label FROM onboarding_observations WHERE client_ref = ? AND status = 'missing' ORDER BY label").all(ref) as Array<{ label: string }>
  if (missing.length) {
    const named = missing.slice(0, 3).map((m) => m.label.toLowerCase()).join(', ')
    const s = pick('document_request', `Still missing from the client’s file: ${named}${missing.length > 3 ? ` and ${missing.length - 3} more` : ''}.`)
    if (s) return s
  }

  // 5. A new client who hasn't had a welcome letter.
  const status = (db.prepare('SELECT status FROM clients WHERE ref = ?').get(ref) as { status: string | null } | undefined)?.status ?? ''
  if (/^(onboarding|prospect)$/i.test(status)) {
    const welcomed = db.prepare("SELECT 1 FROM communication_log WHERE client_ref = ? AND template_key = 'welcome_letter'").get(ref)
    if (!welcomed) return pick('welcome_letter', 'A new client, and no welcome letter has been sent yet.')
  }
  return null
}
