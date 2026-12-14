/**
 * What Companies House says about the practice's clients — plain functions
 * over the database, tested without Electron or the network.
 *
 *   watchedCompanies()    the live clients with a company number, by number
 *   companiesDue()        the companies the check should look at next
 *   compareProfile()      what changed between the last profile seen and this one
 *   changesFromEvent()    what a stream event means for a client
 *   recordProfile()       saves a profile, the changes found, the client's company status
 *   recordProblem()       notes a company that couldn't be checked
 *   recordChanges()       saves changes, each once, raising notifications for red flags
 *   listChanges()         the recent changes a person may see
 *   companyStateFor()     a client company as last seen
 *   listFlagged()         the watched companies with a red flag as last seen
 *   listNotFound()        the watched companies the check couldn't find
 *
 * Two sources feed the same list: the daily check of each client company's
 * profile (needs the practice's API key) and the stream (needs a streaming
 * key). Red flags — a strike-off proposal, insolvency, a status other than
 * active, accounts or a confirmation statement overdue at Companies House —
 * are marked, for Risk and notifications. The client record's company
 * status follows the register, recorded in the audit log by the app.
 */
import type { ChFlaggedCompany, ChFlaggedQuery, ChNotFoundCompany, ChChange, ChChangeCategory, ChChangesQuery, ChCompanyState, CompanyProfile } from '@shared/contracts/integrations'
import { CH_CHANGE_CATEGORY_LABELS, companyNumber, isRedStatus, STRIKE_OFF_DETAIL, humanise } from '@shared/domain/companies-house'
import { CLIENT_STATUS_LABELS, companyStatusLabel, isClientStatus, liveClientsSql } from '@shared/domain/client-status'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../../access/audit'
import { raiseIssue, resolveIssue } from '../../access/issues'
import { notify } from '../../access/notify'
import { clientScopeSql } from '../../access/policy'
import type { Db } from '../../db/connection'
import type { ClientsRow } from '../../db/schema.generated'
import { invalid } from '../../ipc/errors'
import { announceClientChange } from '../../records/clients/hooks'
import { personName, profileRedFlags } from './client'
import type { ChStreamEvent } from './stream'

/** The actor the daily check and the stream write as. */
export const CH_ACTOR: SystemActor = Object.freeze({ kind: 'system', name: 'Companies House check' })

export const RED_FLAG_KIND = 'companiesHouse.redFlag'
export const changeSubjectKey = (id: number): string => `ch:change:${id}`
export const notFoundIssueKey = (clientId: number): string => `ch:not-found:${clientId}`

/** A client company the app watches. */
export interface WatchedCompany {
  companyNumber: string
  clientId: number
  clientCode: string
  clientName: string
  assignedTo: number | null
}

/** One row of ch_company_state. */
export interface CompanyStateRow {
  company_number: string
  company_name: string | null
  status: string | null
  status_detail: string | null
  accounts_next_due: string | null
  accounts_overdue: 0 | 1 | null
  last_accounts_made_up_to: string | null
  cs_next_due: string | null
  cs_overdue: 0 | 1 | null
  cs_last_made_up_to: string | null
  registered_office: string | null
  has_insolvency_history: 0 | 1 | null
  has_charges: 0 | 1 | null
  profile_json: string | null
  checked_at: string
  problem: string | null
}

/** A change before it is saved. */
export interface ChangeDraft {
  category: ChChangeCategory
  redFlag: boolean
  summary: string
  /** Recorded once: the same key is never saved twice. */
  key: string
  detail?: Record<string, unknown> | null
  publishedAt?: string | null
}

/** The live clients with a company number Companies House would recognise, by number (the first client when two share one). */
export function watchedCompanies(db: Db): Map<string, WatchedCompany> {
  const rows = db
    .prepare(`SELECT c.id, c.code, c.name, c.assigned_to, c.company_number FROM clients c WHERE c.company_number IS NOT NULL AND trim(c.company_number) <> '' AND ${liveClientsSql('c')} ORDER BY c.id`)
    .all() as Array<{ id: number; code: string; name: string; assigned_to: number | null; company_number: string }>
  const out = new Map<string, WatchedCompany>()
  for (const r of rows) {
    const n = companyNumber(r.company_number)
    if (n && !out.has(n)) out.set(n, { companyNumber: n, clientId: r.id, clientCode: r.code, clientName: r.name, assignedTo: r.assigned_to })
  }
  return out
}

/**
 * How old a company's last check must be before the check looks at it again
 * (OD-66): over an hour at the first look after the app starts, so a restart
 * fetches what is not fresh, and over four hours at every look after that.
 */
export const DUE_AT_START_HOURS = 1
export const DUE_HOURS = 4

/** The companies the check should look at: those last checked over `olderThanHours` ago, never checked first, then those checked longest ago. */
export function companiesDue(db: Db, now: Date, olderThanHours = DUE_HOURS): WatchedCompany[] {
  const cutoff = new Date(now.getTime() - olderThanHours * 3_600_000).toISOString()
  const checked = new Map((db.prepare('SELECT company_number, checked_at FROM ch_company_state').all() as Array<{ company_number: string; checked_at: string }>).map((r) => [r.company_number, r.checked_at]))
  return [...watchedCompanies(db).values()]
    .filter((c) => (checked.get(c.companyNumber) ?? '') < cutoff)
    .sort((a, b) => (checked.get(a.companyNumber) ?? '').localeCompare(checked.get(b.companyNumber) ?? '') || a.clientId - b.clientId)
}

// ── Profiles ─────────────────────────────────────────────────────────────────

const bit = (v: boolean | null): 0 | 1 | null => (v === null ? null : v ? 1 : 0)

export function stateFromProfile(p: CompanyProfile, checkedAt: string, raw: Record<string, unknown> | null = null): CompanyStateRow {
  return {
    company_number: p.companyNumber,
    company_name: p.name,
    status: p.status,
    status_detail: p.statusDetail,
    accounts_next_due: p.accounts.nextDue,
    accounts_overdue: bit(p.accounts.overdue),
    last_accounts_made_up_to: p.accounts.lastMadeUpTo,
    cs_next_due: p.confirmationStatement.nextDue,
    cs_overdue: bit(p.confirmationStatement.overdue),
    cs_last_made_up_to: p.confirmationStatement.lastMadeUpTo,
    registered_office: p.registeredOffice,
    has_insolvency_history: bit(p.hasInsolvencyHistory),
    has_charges: bit(p.hasCharges),
    profile_json: raw ? JSON.stringify(raw) : null,
    checked_at: checkedAt,
    problem: null
  }
}

/** A company status in words, as a sentence would use it. */
const STATUS_WORDS: Record<string, string> = {
  active: 'active',
  dissolved: 'dissolved',
  liquidation: 'in liquidation',
  receivership: 'in receivership',
  administration: 'in administration',
  'voluntary-arrangement': 'in a voluntary arrangement',
  'converted-closed': 'converted or closed',
  'insolvency-proceedings': 'in insolvency proceedings',
  registered: 'registered',
  removed: 'removed from the register',
  closed: 'closed',
  open: 'open'
}
export const statusWords = (status: string | null): string => (status ? (STATUS_WORDS[status] ?? status.replace(/-/g, ' ')) : 'unknown')

const longDate = (iso: string | null): string => (iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : '')
const sameText = (a: string | null, b: string | null): boolean => (a ?? '').replace(/\s+/g, ' ').trim().toLowerCase() === (b ?? '').replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * What changed between the last profile seen (null: the first check) and
 * this one. At the first check only red flags are reported: everything else
 * is how the company already was.
 */
export function compareProfile(before: CompanyStateRow | null, after: CompanyStateRow): ChangeDraft[] {
  const n = after.company_number
  const day = after.checked_at.slice(0, 10)
  const out: ChangeDraft[] = []
  const add = (category: ChChangeCategory, red: boolean, summary: string, value: string, detail?: Record<string, unknown>): void => {
    out.push({ category, redFlag: red, summary, key: `check:${n}:${category}:${value}:${day}`, detail: detail ?? null })
  }

  if (!before) {
    const first = ' (found at the first check)'
    if (isRedStatus(after.status)) add('status', true, `Status at Companies House: ${statusWords(after.status)}${first}`, after.status ?? '')
    if (after.status_detail === STRIKE_OFF_DETAIL) add('strike_off', true, `Proposal to strike off the company${first}`, 'on')
    if (after.accounts_overdue === 1) add('accounts_overdue', true, `Accounts overdue at Companies House${after.accounts_next_due ? `: due ${longDate(after.accounts_next_due)}` : ''}${first}`, after.accounts_next_due ?? 'on')
    if (after.cs_overdue === 1) add('confirmation_overdue', true, `Confirmation statement overdue at Companies House${after.cs_next_due ? `: due ${longDate(after.cs_next_due)}` : ''}${first}`, after.cs_next_due ?? 'on')
    return out
  }

  if (before.status && after.status && before.status !== after.status) {
    if (isRedStatus(after.status)) add('status', true, `Status changed to ${statusWords(after.status)} (was ${statusWords(before.status)})`, after.status, { from: before.status, to: after.status })
    else add('status', false, `Status is ${statusWords(after.status)} again (was ${statusWords(before.status)})`, after.status, { from: before.status, to: after.status })
  }
  if (after.status_detail === STRIKE_OFF_DETAIL && before.status_detail !== STRIKE_OFF_DETAIL) add('strike_off', true, 'Proposal to strike off the company', 'on')
  if (before.status_detail === STRIKE_OFF_DETAIL && after.status_detail !== STRIKE_OFF_DETAIL && after.status === 'active') add('strike_off', false, 'The strike-off proposal has ended; the company is active', 'off')
  if (after.accounts_overdue === 1 && before.accounts_overdue !== 1) add('accounts_overdue', true, `Accounts overdue at Companies House${after.accounts_next_due ? `: due ${longDate(after.accounts_next_due)}` : ''}`, after.accounts_next_due ?? 'on')
  if (before.accounts_overdue === 1 && after.accounts_overdue === 0) add('accounts_overdue', false, 'Accounts no longer overdue at Companies House', 'off')
  if (after.cs_overdue === 1 && before.cs_overdue !== 1) add('confirmation_overdue', true, `Confirmation statement overdue at Companies House${after.cs_next_due ? `: due ${longDate(after.cs_next_due)}` : ''}`, after.cs_next_due ?? 'on')
  if (before.cs_overdue === 1 && after.cs_overdue === 0) add('confirmation_overdue', false, 'Confirmation statement no longer overdue at Companies House', 'off')
  if (after.last_accounts_made_up_to && after.last_accounts_made_up_to !== before.last_accounts_made_up_to) add('accounts', false, `Accounts filed, made up to ${longDate(after.last_accounts_made_up_to)}`, after.last_accounts_made_up_to)
  if (after.cs_last_made_up_to && after.cs_last_made_up_to !== before.cs_last_made_up_to) add('confirmation', false, `Confirmation statement filed, made up to ${longDate(after.cs_last_made_up_to)}`, after.cs_last_made_up_to)
  if (before.registered_office && after.registered_office && !sameText(before.registered_office, after.registered_office)) {
    add('address', false, `Registered office changed to ${after.registered_office}`, after.registered_office.slice(0, 60), { from: before.registered_office, to: after.registered_office })
  }
  if (before.company_name && after.company_name && !sameText(before.company_name, after.company_name)) {
    add('name', false, `Name changed from ${before.company_name} to ${after.company_name}`, after.company_name, { from: before.company_name, to: after.company_name })
  }
  if (after.has_insolvency_history === 1 && before.has_insolvency_history === 0) add('insolvency', true, 'Insolvency history now shown at Companies House', 'on')
  if (after.has_charges === 1 && before.has_charges === 0) add('charges', false, 'A charge is now registered against the company', 'on')
  return out
}

// ── Stream events ────────────────────────────────────────────────────────────

/** The company an event is about: from its address ("/company/01234567/…"), else the profile itself. */
export function eventCompany(event: Pick<ChStreamEvent, 'resourceUri' | 'resourceId' | 'data' | 'endpoint'>): string | null {
  const fromUri = /^\/company\/([A-Za-z0-9]+)(?:\/|$)/.exec(event.resourceUri ?? '')
  if (fromUri) return companyNumber(fromUri[1])
  if (event.endpoint === '/companies') return companyNumber(event.data.company_number ?? event.resourceId)
  return null
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const date = (v: unknown): string | null => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null)

const ROLE_WORDS: Record<string, string> = {
  director: 'director',
  secretary: 'secretary',
  'llp-member': 'LLP member',
  'llp-designated-member': 'designated LLP member',
  'corporate-director': 'corporate director',
  'corporate-secretary': 'corporate secretary',
  'nominee-director': 'nominee director'
}

/**
 * What a stream event means, as changes to record. The company profile
 * stream is compared with the last profile seen by the caller
 * (compareProfile), so it isn't handled here. Events the practice needn't
 * hear about give nothing.
 */
export function changesFromEvent(event: ChStreamEvent): ChangeDraft[] {
  const d = event.data
  const values = (d.description_values && typeof d.description_values === 'object' ? d.description_values : {}) as Record<string, unknown>
  const at = event.publishedAt
  const id = event.timepoint !== null ? `t${event.timepoint}` : `${event.resourceUri || event.resourceId}:${at ?? ''}`
  const one = (category: ChChangeCategory, red: boolean, summary: string, key: string, detail?: Record<string, unknown>): ChangeDraft[] => [{ category, redFlag: red, summary, key: `stream:${key}`, detail: detail ?? null, publishedAt: at }]
  const deleted = event.type === 'deleted'

  switch (event.endpoint) {
    case '/filings': {
      const type = String(d.type ?? '').toUpperCase()
      const category = String(d.category ?? '')
      const key = `filing:${text(d.transaction_id) ?? id}`
      const madeUp = date(values.made_up_date)
      const officer = values.officer_name ? personName(values.officer_name) : null
      if (deleted) return []
      if (type === 'GAZ1' || type === 'GAZ1(A)') return one('strike_off', true, `First Gazette notice for strike-off${type === 'GAZ1(A)' ? ' (the company applied)' : ''}`, key, { type })
      if (type === 'GAZ2' || type === 'GAZ2(A)') return one('status', true, 'Dissolved: final Gazette notice published', key, { type })
      if (type === 'DS01') return one('strike_off', true, 'The company has applied to be struck off (form DS01)', key, { type })
      if (type === 'DS02') return one('strike_off', false, 'The application to strike off was withdrawn', key, { type })
      if (type.startsWith('SOAS')) return one('strike_off', false, 'Strike-off action suspended', key, { type })
      if (category === 'liquidation' || category === 'insolvency' || /^(LIQ|LRESEX|AM\d|600|4\.)/.test(type)) return one('insolvency', true, `Insolvency filing: ${humanise(text(d.description)) || type}`, key, { type })
      if (type === 'AA') return one('accounts', false, `Accounts filed${madeUp ? `, made up to ${longDate(madeUp)}` : ''}`, key, { type })
      if (type === 'AA01') return one('accounts', false, 'Accounting reference date changed', key, { type })
      if (type === 'CS01') return one('confirmation', false, `Confirmation statement filed${madeUp ? `, made up to ${longDate(madeUp)}` : ''}`, key, { type })
      if (/^AP0[1-4]$/.test(type)) return one('officers', false, `${officer ?? 'An officer'} appointed`, key, { type })
      if (/^TM0[12]$/.test(type)) return one('officers', false, `${officer ?? 'An officer'}’s appointment ended`, key, { type })
      if (/^CH0[1-4]$/.test(type)) return one('officers', false, `${officer ?? 'An officer'}’s details changed`, key, { type })
      if (type === 'AD01') return one('address', false, 'Registered office address changed', key, { type })
      if (/^PSC0[1-9]$/.test(type)) return one('psc', false, `People with significant control: ${humanise(text(d.description)) || type}`, key, { type })
      if (type === 'MR01') return one('charges', false, 'Charge registered', key, { type })
      if (type === 'MR04') return one('charges', false, 'Charge satisfied', key, { type })
      if (type === 'NM01' || type === 'CERTNM' || type === 'CONNOT' || category === 'change-of-name') return one('name', false, 'Change of name filed', key, { type })
      return one('filing', false, `Filed: ${humanise(text(d.description)) || 'a document'}${type ? ` (${type})` : ''}`, key, { type })
    }
    case '/officers': {
      const who = personName(d.name)
      const role = ROLE_WORDS[String(d.officer_role ?? '')] ?? (text(d.officer_role) ?? 'officer').replace(/-/g, ' ')
      const key = `officer:${event.resourceId || event.resourceUri}:${id}`
      if (deleted) return one('officers', false, `${who}’s appointment was removed from the register`, key)
      const resigned = date(d.resigned_on)
      if (resigned) return one('officers', false, `${who} stopped being ${role} on ${longDate(resigned)}`, key)
      const changed = event.fieldsChanged
      if (!changed || changed.includes('appointed_on')) {
        const on = date(d.appointed_on)
        return one('officers', false, `${who} appointed ${role}${on ? ` on ${longDate(on)}` : ''}`, key)
      }
      return one('officers', false, `${who}’s details changed (${changed.join(', ').replace(/_/g, ' ')})`, key)
    }
    case '/persons-with-significant-control': {
      const who = personName(d.name ?? 'A person with significant control')
      const key = `psc:${event.resourceId || event.resourceUri}:${id}`
      if (deleted) return one('psc', false, `${who} removed from the register of people with significant control`, key)
      const ceased = date(d.ceased_on)
      if (ceased) return one('psc', false, `${who} stopped being a person with significant control on ${longDate(ceased)}`, key)
      return one('psc', false, `${who} recorded as a person with significant control`, key)
    }
    case '/persons-with-significant-control-statements':
      return deleted ? [] : one('psc', false, `Statement about people with significant control: ${humanise(text(d.statement)) || 'filed'}`, `psc-statement:${id}`)
    case '/charges': {
      if (deleted) return []
      const classification = d.classification && typeof d.classification === 'object' ? (d.classification as Record<string, unknown>) : {}
      const what = text(classification.description) ?? 'a charge'
      const key = `charge:${event.resourceId || event.resourceUri}:${id}`
      return String(d.status) === 'fully-satisfied' ? one('charges', false, `Charge satisfied: ${what}`, key) : one('charges', false, `Charge registered or changed: ${what}`, key)
    }
    case '/insolvency-cases': {
      if (deleted) return []
      const cases = Array.isArray(d.cases) ? (d.cases as Array<Record<string, unknown>>) : []
      const kind = humanise(text(cases[0]?.type)) || 'Insolvency case'
      return one('insolvency', true, `Insolvency: ${kind}`, `insolvency:${id}`)
    }
    case '/company-exemptions':
      return deleted ? [] : one('other', false, 'Exemptions from filing or disclosure changed', `exemptions:${id}`)
    default:
      return []
  }
}

// ── Saving ───────────────────────────────────────────────────────────────────

/**
 * Saves changes, each once (a repeated key is ignored), and tells the
 * client's assignee and the managers about each red flag. Returns the ids
 * of the changes saved now.
 */
export function recordChanges(db: Db, company: Pick<WatchedCompany, 'companyNumber' | 'clientId' | 'clientName' | 'assignedTo'>, source: 'check' | 'stream', drafts: readonly ChangeDraft[], now: Date): number[] {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO ch_changes (company_number, client_id, source, category, red_flag, summary, detail, change_key, published_at, found_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const ids: number[] = []
  const at = now.toISOString()
  for (const c of drafts) {
    const r = insert.run(company.companyNumber, company.clientId, source, c.category, c.redFlag ? 1 : 0, c.summary.slice(0, 500), c.detail ? JSON.stringify(c.detail) : null, c.key, c.publishedAt ?? null, at)
    if (!r.changes) continue
    const id = Number(r.lastInsertRowid)
    ids.push(id)
    if (c.redFlag) {
      const base = {
        kind: RED_FLAG_KIND,
        severity: c.category === 'strike_off' || c.category === 'insolvency' || c.category === 'status' ? ('danger' as const) : ('warning' as const),
        title: `${company.clientName}: ${c.summary}`,
        body: 'Found at Companies House. Open the client’s Companies House tab to see the register.',
        subjectKey: changeSubjectKey(id),
        clientId: company.clientId,
        route: 'clientFile',
        routeParams: { clientId: company.clientId, tab: 'companiesHouse' }
      }
      notify(db, { ...base, audience: 'managers' }, now)
      if (company.assignedTo !== null) notify(db, { ...base, recipientId: company.assignedTo }, now)
    }
  }
  return ids
}

export function readState(db: Db, number: string): CompanyStateRow | null {
  return (db.prepare('SELECT * FROM ch_company_state WHERE company_number = ?').get(number) as CompanyStateRow | undefined) ?? null
}

function saveState(db: Db, s: CompanyStateRow, now: Date): void {
  const cols = Object.keys(s) as Array<keyof CompanyStateRow>
  db.prepare(
    `INSERT INTO ch_company_state (${cols.join(', ')}, updated_at) VALUES (${cols.map(() => '?').join(', ')}, ?)
     ON CONFLICT(company_number) DO UPDATE SET ${cols
       .filter((c) => c !== 'company_number')
       .map((c) => `${c} = excluded.${c}`)
       .join(', ')}, updated_at = excluded.updated_at`
  ).run(...cols.map((c) => s[c]), now.toISOString())
}

/** The company status the client record should hold for this state: the strike-off detail when there is one, else the status. */
export const registerStatus = (s: Pick<CompanyStateRow, 'status' | 'status_detail'>): string | null => (s.status_detail === STRIKE_OFF_DETAIL ? STRIKE_OFF_DETAIL : s.status)

/**
 * Brings the client record's company status in line with the register,
 * recorded in the audit log by `who` (the app for the daily check) with
 * what it was before, and announced so deadlines follow (a dissolved
 * company leaves the deadline list). True when something changed.
 */
export function applyCompanyStatus(db: Db, who: Actor | SystemActor, clientId: number, status: string | null, now: Date): boolean {
  if (!status) return false
  const before = db.prepare('SELECT id, name, code, company_status FROM clients WHERE id = ?').get(clientId) as { id: number; name: string; code: string; company_status: string | null } | undefined
  if (!before || (before.company_status ?? '').toLowerCase() === status.toLowerCase()) return false
  db.prepare("UPDATE clients SET company_status = ?, updated_at = ? WHERE id = ?").run(status, now.toISOString(), clientId)
  recordChange(
    db,
    who,
    {
      action: 'clients.update',
      entity: 'client',
      entityId: clientId,
      clientId,
      summary: `Company status at Companies House: ${companyStatusLabel(status) ?? status}`,
      before: { company_status: before.company_status },
      after: { company_status: status }
    },
    now
  )
  announceClientChange(db, { kind: 'updated', clientId, fields: ['companyStatus'] }, { actor: who, now })
  return true
}

export interface RecordedProfile {
  /** The changes saved now. */
  changeIds: number[]
  firstCheck: boolean
  /** The client record's company status was brought up to date. */
  clientUpdated: boolean
}

/**
 * Saves a company's profile as checked now: the changes since the last one,
 * the new state, and — unless told not to — the client's company status
 * (audited, by the app). One transaction.
 */
export function recordProfile(
  db: Db,
  company: Pick<WatchedCompany, 'companyNumber' | 'clientId' | 'clientName' | 'assignedTo'>,
  profile: CompanyProfile,
  now: Date,
  opts: { source?: 'check' | 'stream'; who?: Actor | SystemActor; raw?: Record<string, unknown> | null; updateClient?: boolean } = {}
): RecordedProfile {
  return db.transaction((): RecordedProfile => {
    if (!profile.status) throw new Error('A company profile without a status')
    const before = readState(db, company.companyNumber)
    let raw: Record<string, unknown> | null = opts.raw ?? null
    if (!raw && before?.profile_json) {
      try {
        raw = JSON.parse(before.profile_json) as Record<string, unknown>
      } catch {
        raw = null
      }
    }
    const after = stateFromProfile({ ...profile, companyNumber: company.companyNumber }, now.toISOString(), raw)
    // Before the first proper check, a "not found" row holds no profile to compare with.
    const comparable = before && before.status !== null ? before : null
    const changes = compareProfile(comparable, after)
    saveState(db, after, now)
    const changeIds = recordChanges(db, company, opts.source ?? 'check', changes, now)
    resolveIssue(db, notFoundIssueKey(company.clientId), null, now)
    let clientUpdated = false
    if (opts.updateClient !== false) clientUpdated = applyCompanyStatus(db, opts.who ?? CH_ACTOR, company.clientId, registerStatus(after), now)
    return { changeIds, firstCheck: !comparable, clientUpdated }
  })()
}

/** Notes that a company couldn't be checked, keeping what was known before; "not found" is raised as a data issue on the client. */
export function recordProblem(db: Db, company: Pick<WatchedCompany, 'companyNumber' | 'clientId' | 'clientName'>, problem: string, now: Date, notFound = false): void {
  db.transaction(() => {
    const before = readState(db, company.companyNumber)
    const blank: CompanyStateRow = {
      company_number: company.companyNumber,
      company_name: null,
      status: null,
      status_detail: null,
      accounts_next_due: null,
      accounts_overdue: null,
      last_accounts_made_up_to: null,
      cs_next_due: null,
      cs_overdue: null,
      cs_last_made_up_to: null,
      registered_office: null,
      has_insolvency_history: null,
      has_charges: null,
      profile_json: null,
      checked_at: now.toISOString(),
      problem: null
    }
    saveState(db, { ...(before ?? blank), company_number: company.companyNumber, checked_at: now.toISOString(), problem: problem.slice(0, 300) }, now)
    if (notFound) {
      raiseIssue(
        db,
        {
          dedupeKey: notFoundIssueKey(company.clientId),
          source: 'companies_house',
          kind: 'company_not_found',
          severity: 'warning',
          title: `Company number ${company.companyNumber} isn’t at Companies House`,
          detail: `${company.clientName}’s company number was not found on the register at the daily check. Check the number on the client record.`,
          clientId: company.clientId,
          entity: 'client',
          entityId: company.clientId,
          field: 'company_number'
        },
        now
      )
    }
  })()
}

// ── Reading ──────────────────────────────────────────────────────────────────

interface ChangeDbRow {
  id: number
  company_number: string
  client_id: number | null
  client_code: string | null
  client_name: string | null
  source: 'check' | 'stream'
  category: ChChangeCategory
  red_flag: number
  summary: string
  published_at: string | null
  found_at: string
}

const toChange = (r: ChangeDbRow): ChChange => ({
  id: r.id,
  companyNumber: r.company_number,
  client: r.client_id !== null && r.client_code !== null && r.client_name !== null ? { id: r.client_id, code: r.client_code, name: r.client_name } : null,
  source: r.source,
  category: r.category,
  categoryLabel: CH_CHANGE_CATEGORY_LABELS[r.category] ?? r.category,
  redFlag: r.red_flag === 1,
  summary: r.summary,
  publishedAt: r.published_at,
  foundAt: r.found_at
})

/** The recent changes for the clients this person may see, newest first. */
export function listChanges(db: Db, actor: Actor, query: ChChangesQuery | undefined, now: Date): ChChange[] {
  const q = (query && typeof query === 'object' ? query : {}) as ChChangesQuery
  const days = q.days ?? 14
  if (!Number.isInteger(days) || days < 1 || days > 400) throw invalid('Choose how many days of changes to show: 1 to 400.', 'days')
  if (q.limit !== undefined && !(Number.isInteger(q.limit) && q.limit >= 1 && q.limit <= 1000)) throw invalid('Show 1 to 1,000 changes.', 'limit')
  if (q.category !== undefined && q.category !== null && !(q.category in CH_CHANGE_CATEGORY_LABELS)) throw invalid('Choose a kind of change from the list.', 'category')
  const limit = q.limit ?? 300
  const scope = clientScopeSql(actor, 'c')
  const since = new Date(now.getTime() - days * 86_400_000).toISOString()
  const params: unknown[] = [since, ...scope.params]
  let sql = `
    SELECT ch.id, ch.company_number, ch.client_id, c.code AS client_code, c.name AS client_name, ch.source, ch.category, ch.red_flag, ch.summary, ch.published_at, ch.found_at
      FROM ch_changes ch JOIN clients c ON c.id = ch.client_id
     WHERE ch.found_at >= ? AND ${scope.sql}`
  if (q.clientId) {
    sql += ' AND ch.client_id = ?'
    params.push(q.clientId)
  }
  if (q.redFlagsOnly) sql += ' AND ch.red_flag = 1'
  if (q.category) {
    sql += ' AND ch.category = ?'
    params.push(q.category)
  }
  sql += ' ORDER BY ch.found_at DESC, ch.id DESC LIMIT ?'
  params.push(limit)
  return (db.prepare(sql).all(...params) as ChangeDbRow[]).map(toChange)
}

export function toCompanyState(r: CompanyStateRow): ChCompanyState {
  const bool = (v: 0 | 1 | null): boolean | null => (v === null ? null : v === 1)
  return {
    companyNumber: r.company_number,
    companyName: r.company_name,
    status: r.status,
    statusLabel: companyStatusLabel(r.status),
    statusDetail: r.status_detail,
    accountsNextDue: r.accounts_next_due,
    accountsOverdue: bool(r.accounts_overdue),
    lastAccountsMadeUpTo: r.last_accounts_made_up_to,
    csNextDue: r.cs_next_due,
    csOverdue: bool(r.cs_overdue),
    csLastMadeUpTo: r.cs_last_made_up_to,
    registeredOffice: r.registered_office,
    hasInsolvencyHistory: bool(r.has_insolvency_history),
    hasCharges: bool(r.has_charges),
    checkedAt: r.checked_at,
    problem: r.problem,
    redFlags: profileRedFlags({ status: r.status, statusDetail: r.status_detail, accountsOverdue: bool(r.accounts_overdue), csOverdue: bool(r.cs_overdue), hasInsolvencyHistory: bool(r.has_insolvency_history) })
  }
}

/** One client company's latest state, if it has been checked. */
export function companyStateFor(db: Db, number: string | null): ChCompanyState | null {
  const n = companyNumber(number)
  if (!n) return null
  const row = readState(db, n)
  return row ? toCompanyState(row) : null
}

/** Watched companies with a red flag as last seen, and those not found. */
export function watchCounts(db: Db): { companies: number; notFound: number; redFlags: number } {
  const watched = watchedCompanies(db)
  let notFound = 0
  let redFlags = 0
  for (const r of db.prepare('SELECT * FROM ch_company_state').all() as CompanyStateRow[]) {
    if (!watched.has(r.company_number)) continue
    if (r.problem?.startsWith('Not found')) notFound += 1
    if (toCompanyState(r).redFlags.length) redFlags += 1
  }
  return { companies: watched.size, notFound, redFlags }
}

// ── The watch screen's lists (07 §16.2, §16.4) ───────────────────────────────

/** Changes that raise or clear a red flag as last seen; a clearing one ends the run of flags before it. */
const FLAG_CATEGORIES = ['status', 'strike_off', 'accounts_overdue', 'confirmation_overdue', 'insolvency'] as const

/** A client in the watch's lists, with the company number scopedCompanies filters to non-null. */
type ScopedClientRow = Pick<ClientsRow, 'id' | 'code' | 'name' | 'status' | 'company_status'> & { company_number: NonNullable<ClientsRow['company_number']> }

/**
 * The live clients this person may see that have a company number
 * Companies House would recognise, each with the number as looked up and
 * its state as last seen (null when never checked). A number two clients
 * share gives a row for each.
 */
function scopedCompanies(db: Db, actor: Actor): Array<{ client: ScopedClientRow; number: string; state: CompanyStateRow | null }> {
  const scope = clientScopeSql(actor, 'c')
  const clients = db
    .prepare(
      `SELECT c.id, c.code, c.name, c.status, c.company_status, c.company_number FROM clients c
        WHERE c.company_number IS NOT NULL AND trim(c.company_number) <> '' AND ${liveClientsSql('c')} AND ${scope.sql}
        ORDER BY c.name COLLATE NOCASE, c.id`
    )
    .all(...scope.params) as ScopedClientRow[]
  const states = new Map((db.prepare('SELECT * FROM ch_company_state').all() as CompanyStateRow[]).map((r) => [r.company_number, r]))
  const out: Array<{ client: ScopedClientRow; number: string; state: CompanyStateRow | null }> = []
  for (const client of clients) {
    const number = companyNumber(client.company_number)
    if (number) out.push({ client, number, state: states.get(number) ?? null })
  }
  return out
}

const clientRef = (c: ScopedClientRow): { id: number; code: string; name: string } => ({ id: c.id, code: c.code, name: c.name })

/** When the red flags still standing were first found: the earliest red-flag change since the last change that cleared one. */
function flaggedSince(db: Db, number: string): string | null {
  const categories = FLAG_CATEGORIES.map(() => '?').join(', ')
  const row = db
    .prepare(
      `SELECT MIN(found_at) AS since FROM ch_changes
        WHERE company_number = ? AND red_flag = 1
          AND found_at >= coalesce((SELECT MAX(found_at) FROM ch_changes WHERE company_number = ? AND red_flag = 0 AND category IN (${categories})), '')`
    )
    .get(number, number, ...FLAG_CATEGORIES) as { since: string | null }
  return row.since
}

/**
 * Every watched company with a red flag as last seen, for the clients this
 * person may see (managers and partners every client, staff their own):
 * the client, the company, the flags in words, since when, and the
 * client's status in the app. A company not found at its last check keeps
 * the flags it had before. Nothing is stored: a view over ch_company_state.
 */
export function listFlagged(db: Db, actor: Actor, query?: ChFlaggedQuery): ChFlaggedCompany[] {
  const q = (query && typeof query === 'object' ? query : {}) as ChFlaggedQuery
  if (q.limit !== undefined && !(Number.isInteger(q.limit) && q.limit >= 1 && q.limit <= 1000)) throw invalid('Show 1 to 1,000 companies.', 'limit')
  const out: ChFlaggedCompany[] = []
  for (const { client, number, state } of scopedCompanies(db, actor)) {
    if (out.length >= (q.limit ?? 300)) break
    if (!state) continue
    const { redFlags } = toCompanyState(state)
    if (!redFlags.length) continue
    out.push({
      client: clientRef(client),
      clientStatus: client.status,
      clientStatusLabel: isClientStatus(client.status) ? CLIENT_STATUS_LABELS[client.status] : client.status,
      clientCompanyStatus: client.company_status,
      clientCompanyStatusLabel: companyStatusLabel(client.company_status),
      companyNumber: number,
      companyName: state.company_name,
      redFlags,
      since: flaggedSince(db, number),
      checkedAt: state.checked_at
    })
  }
  return out
}

/** The watched companies the check couldn't find at Companies House, for the clients this person may see, with the number as the client record holds it. */
export function listNotFound(db: Db, actor: Actor): ChNotFoundCompany[] {
  return scopedCompanies(db, actor)
    .filter(({ state }) => state?.problem?.startsWith('Not found'))
    .map(({ client, number, state }) => ({ client: clientRef(client), numberAsHeld: client.company_number, companyNumber: number, problem: state!.problem!, checkedAt: state!.checked_at }))
}
