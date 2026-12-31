/**
 * Onboarding gaps: what each current client must have on file before work
 * starts, by type of client and by the services the practice provides.
 * Ported from the earlier build's requirements, with its faults put right:
 * individuals are never asked for company details, details held on contact
 * records count, clients the practice no longer acts for are left out, and
 * clearing a field flags it again. Owned by the compliance domain.
 *
 *   the rules    REQUIREMENTS below are data: each says when it applies and
 *                what on the client's record (its fields, contacts and
 *                registers) meets it. To change what is asked, change them.
 *   evidence     a requirement another part of the app answers (an AML
 *                check, an agent authorisation) is met when that domain says
 *                so, through registerOnboardingEvidence().
 *   marks        a person can mark a gap Provided (held elsewhere) or
 *                Waived (with a reason); a mark stands in for the record
 *                only until the record has it, then it is dropped, so
 *                clearing the field later flags it again. A recheck keeps
 *                every mark the record doesn't yet cover.
 *   live         gaps are worked out from the record each time they are
 *                read, so they are never out of date; Recheck all clients
 *                tidies the marks of the clients the person may see (staff:
 *                their own) and, run by a manager or a partner, notes when
 *                every client was checked.
 *   VAT evidence a VAT number or a VAT return on file with no VAT service
 *                running is a gap of its own, in the words of the deadline
 *                rules' "cannot work out" note (VAT_EVIDENCE_WITHOUT_SERVICE,
 *                07 §24 item 4, DC-3): the rules make no VAT return for it,
 *                so the client must not look complete. Adding the service
 *                closes it; a person may waive it with a reason.
 */
import type { ClientType, PersonRef } from '@shared/contracts/clients'
import { CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import type { ClientGapItem, ClientGaps, GapClientRow, GapsWorklist, MarkGapInput, RecheckGapsResult, Requirement } from '@shared/contracts/compliance'
import { isNoLongerClient, liveClientsSql } from '@shared/domain/client-status'
import { VAT_EVIDENCE_WITHOUT_SERVICE } from '@shared/domain/deadlines'
import type { Actor } from '@shared/domain/roles'
import { recordChange, type SystemActor } from '../../access/audit'
import { assertClientAccess, clientScopeSql, seesAllClients } from '../../access/policy'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'
import { conflict, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalText, record, requiredId, requiredText } from '../../ipc/input'
import { deadlineClient } from './deadlines'
import { CLIENT_FACT_COLUMNS, CLIENT_FACT_FROM, clientFactsRow, loadFacts, type ClientFacts, type ClientFactsRow } from './facts'

// ── The rules ───────────────────────────────────────────────────────────────

export interface RequirementRule extends Requirement {
  applies: (f: ClientFacts) => boolean
  /** Met by the client's record: its fields, contacts or registers. Left out: only evidence or a mark meets it. */
  onRecord?: (f: ClientFacts) => boolean
}

const has = (v: unknown): boolean => v !== null && v !== undefined && String(v).trim() !== ''
const is = (f: ClientFacts, ...types: ClientType[]): boolean => types.includes(f.client.type)
const uses = (f: ClientFacts, ...services: string[]): boolean => f.services.some((s) => services.includes(s.service))
const members = (f: ClientFacts, ...kinds: string[]): number => kinds.reduce((n, k) => n + (f.memberKinds[k] ?? 0), 0)

const ORGANISATIONS: ClientType[] = ['company', 'llp', 'partnership', 'trust', 'charity']
const HMRC_SERVICES = ['ct600', 'vat', 'payroll', 'self_assessment', 'partnership_return', 'trust_return', 'p11d', 'cis', 'mtd_income_tax']
const CH_SERVICES = ['accounts', 'confirmation_statement', 'company_secretarial']
const atCompaniesHouse = (f: ClientFacts): boolean => is(f, 'company', 'llp')
/** With no services on file at all, the usual work for the type of client is assumed. */
const unknownOr = (f: ClientFacts, ...services: string[]): boolean => f.servicesUnknown || uses(f, ...services)

export const REQUIREMENTS: readonly RequirementRule[] = [
  // Every client.
  { key: 'email', label: 'Email address', reason: 'Needed for correspondence, engagement letters and invoices.', applies: () => true, onRecord: (f) => has(f.client.email) || f.contacts.withEmail > 0 },
  { key: 'phone', label: 'Phone number', reason: 'Needed to reach the client.', applies: () => true, onRecord: (f) => has(f.client.phone) || f.contacts.withPhone > 0 },
  {
    key: 'engagement_letter',
    label: 'Engagement letter',
    reason: 'Professional body rules: agree the terms in writing before work starts.',
    applies: () => true,
    onRecord: (f) => has(f.client.engagement_letter_on)
  },
  { key: 'aml_check', label: 'AML customer due diligence', reason: 'Money Laundering Regulations 2017: identify and verify the client before work starts.', applies: () => true },
  { key: 'signed_64_8', label: 'Agent authorisation (64-8)', reason: 'Lets HMRC deal with the practice on the client’s behalf.', applies: (f) => unknownOr(f, ...HMRC_SERVICES) },

  // Organisations.
  { key: 'contact_name', label: 'A named contact', reason: 'Someone to address correspondence to.', applies: (f) => is(f, ...ORGANISATIONS), onRecord: (f) => f.contacts.withName > 0 },

  // Registered at Companies House.
  { key: 'company_number', label: 'Company number', reason: 'Identifies the company at Companies House.', applies: atCompaniesHouse, onRecord: (f) => has(f.client.company_number) },
  { key: 'incorporation_date', label: 'Incorporation date', reason: 'Gives the confirmation statement dates and the first accounts deadline.', applies: atCompaniesHouse, onRecord: (f) => has(f.client.incorporation_date) },
  { key: 'director', label: 'A director', reason: 'Needed for the engagement letter, AML and filings.', applies: (f) => is(f, 'company'), onRecord: (f) => f.contacts.directors > 0 },
  {
    key: 'year_end',
    label: 'Year end',
    reason: 'Gives the accounts and Corporation Tax deadlines.',
    applies: (f) => is(f, 'company', 'llp', 'charity') || uses(f, 'accounts', 'ct600'),
    onRecord: (f) => f.client.year_end_month !== null
  },
  {
    key: 'auth_code',
    label: 'Companies House authentication code',
    reason: 'Needed to file at Companies House.',
    applies: (f) => atCompaniesHouse(f) && unknownOr(f, ...CH_SERVICES),
    onRecord: (f) => has(f.client.ch_auth_code_enc)
  },
  {
    key: 'ct_utr',
    label: 'Corporation Tax UTR',
    reason: 'Needed for the CT600 return.',
    applies: (f) => (is(f, 'company') && unknownOr(f, 'ct600')) || (is(f, 'charity') && uses(f, 'ct600')),
    onRecord: (f) => has(f.client.ct_utr)
  },

  // People.
  {
    key: 'utr',
    label: 'Self Assessment UTR',
    reason: 'Needed for the tax return.',
    applies: (f) => is(f, 'individual', 'sole_trader') && unknownOr(f, 'self_assessment', 'mtd_income_tax'),
    onRecord: (f) => has(f.client.utr) || has(f.sa?.utr)
  },
  {
    key: 'nino',
    label: 'National Insurance number',
    reason: 'Needed for the tax return.',
    applies: (f) => is(f, 'individual', 'sole_trader') && unknownOr(f, 'self_assessment', 'mtd_income_tax'),
    onRecord: (f) => has(f.client.nino_enc)
  },

  // Partnerships and LLPs.
  {
    key: 'partnership_utr',
    label: 'Partnership UTR',
    reason: 'Needed for the partnership return (SA800).',
    applies: (f) => is(f, 'partnership', 'llp') && unknownOr(f, 'partnership_return'),
    onRecord: (f) => has(f.client.utr)
  },
  {
    key: 'partners',
    label: 'Partners or members recorded',
    reason: 'Needed for the partnership return and AML.',
    applies: (f) => is(f, 'partnership', 'llp'),
    onRecord: (f) => members(f, 'partner', 'general_partner', 'limited_partner', 'designated_member', 'member') > 0 || f.contacts.partners + f.contacts.members > 0
  },

  // Trusts and charities.
  { key: 'trust_utr', label: 'Trust UTR', reason: 'Needed for the trust and estate return (SA900).', applies: (f) => is(f, 'trust'), onRecord: (f) => has(f.client.utr) },
  {
    key: 'trustees',
    label: 'Trustees recorded',
    reason: 'Needed for the return, AML and the Trust Registration Service.',
    applies: (f) => is(f, 'trust', 'charity'),
    onRecord: (f) => members(f, 'trustee') > 0 || f.contacts.trustees > 0
  },
  { key: 'charity_number', label: 'Charity number', reason: 'Identifies the charity with the Charity Commission.', applies: (f) => is(f, 'charity'), onRecord: (f) => has(f.client.charity_number) },

  // Services.
  { key: 'vat_number', label: 'VAT number', reason: 'Needed for VAT returns.', applies: (f) => uses(f, 'vat'), onRecord: (f) => has(f.client.vat_number) },
  { key: 'vat_stagger', label: 'VAT periods', reason: 'Gives the VAT return deadlines.', applies: (f) => uses(f, 'vat'), onRecord: (f) => has(f.client.vat_stagger) },
  {
    key: 'vat_registered_on',
    label: 'VAT registration date',
    reason: 'HMRC asks for it, with the VAT number, to authorise the practice as agent for VAT.',
    applies: (f) => uses(f, 'vat'),
    onRecord: (f) => has(f.client.vat_registered_on)
  },
  {
    // VAT work on file (a VAT number, or a VAT return open or filed) with no VAT service: no VAT return is worked out,
    // so the gap repeats the deadline note word for word (C6.4a, DC-3). Met only by adding the service, or a mark.
    key: 'vat_service',
    label: 'VAT service',
    reason: VAT_EVIDENCE_WITHOUT_SERVICE,
    applies: (f) => !uses(f, 'vat') && (has(f.client.vat_number) || f.hasVatHistory)
  },
  { key: 'paye_ref', label: 'PAYE reference', reason: 'Needed for payroll submissions.', applies: (f) => uses(f, 'payroll'), onRecord: (f) => has(f.client.paye_ref) || f.payrollSchemes.length > 0 },
  {
    key: 'pension_duties',
    label: 'Workplace pension duties start date',
    reason: 'Gives the auto-enrolment re-declaration deadlines.',
    applies: (f) => uses(f, 'pension'),
    onRecord: (f) => f.pensions.some((p) => has(p.dutiesStartDate))
  }
]

/** 'a limited company', 'an LLP', 'an individual'. */
const aType = (type: ClientType): string => (type === 'llp' ? 'an LLP' : type === 'individual' ? 'an individual' : `a ${CLIENT_TYPE_LABELS[type].toLowerCase()}`)

const RULE_BY_KEY = new Map(REQUIREMENTS.map((r) => [r.key, r]))

export const requirementLabel = (key: string): string => RULE_BY_KEY.get(key)?.label ?? key

// ── Evidence from other domains ─────────────────────────────────────────────

export interface OnboardingEvidence {
  /** Unique: '<domain>.<what>'. Registering the same id again replaces it. */
  id: string
  /** The requirement it answers: 'aml_check', 'signed_64_8', or any other key in REQUIREMENTS. */
  requirement: string
  /** Of these clients, the ones whose requirement is met (read them all in one go). */
  provided: (db: Db, clientIds: readonly number[]) => ReadonlySet<number>
}

const evidence = new Map<string, OnboardingEvidence>()

/**
 * Lets another domain answer a requirement: the aml domain says whose
 * customer due diligence is done ('aml_check'), references whose agent
 * authorisation is in place ('signed_64_8').
 */
export function registerOnboardingEvidence(e: OnboardingEvidence): void {
  if (!RULE_BY_KEY.has(e.requirement)) throw new Error(`“${e.requirement}” isn’t an onboarding requirement.`)
  evidence.set(e.id, e)
}

/** Forgets every evidence provider (tests). */
export function clearOnboardingEvidence(): void {
  evidence.clear()
}

function evidenceFor(db: Db, clientIds: readonly number[]): Map<string, Set<number>> {
  const out = new Map<string, Set<number>>()
  if (clientIds.length === 0) return out
  for (const e of evidence.values()) {
    const met = e.provided(db, clientIds)
    const set = out.get(e.requirement) ?? new Set<number>()
    for (const id of met) set.add(id)
    out.set(e.requirement, set)
  }
  return out
}

// ── Marks ───────────────────────────────────────────────────────────────────

interface MarkRow {
  id: number
  client_id: number
  requirement: string
  status: 'provided' | 'waived'
  reason: string | null
  marked_by: number | null
  marked_by_name: string | null
  updated_at: string
}

function marksFor(db: Db, clientIds: readonly number[]): Map<number, Map<string, MarkRow>> {
  const out = new Map<number, Map<string, MarkRow>>()
  if (clientIds.length === 0) return out
  const rows = db
    .prepare(
      `SELECT m.id, m.client_id, m.requirement, m.status, m.reason, m.marked_by, u.name AS marked_by_name, m.updated_at
       FROM onboarding_marks m LEFT JOIN users u ON u.id = m.marked_by WHERE m.client_id IN (SELECT value FROM json_each(?))`
    )
    .all(JSON.stringify(clientIds)) as MarkRow[]
  for (const r of rows) {
    const m = out.get(r.client_id) ?? new Map<string, MarkRow>()
    m.set(r.requirement, r)
    out.set(r.client_id, m)
  }
  return out
}

// ── Working out ─────────────────────────────────────────────────────────────

interface Evaluated {
  rule: RequirementRule
  status: ClientGapItem['status']
  source: ClientGapItem['source']
  mark: MarkRow | null
  /** Met by the record or evidence, whatever any mark says. */
  covered: boolean
}

function evaluate(f: ClientFacts, marks: Map<string, MarkRow> | undefined, met: Map<string, Set<number>>): Evaluated[] {
  if (isNoLongerClient({ status: f.client.status, companyStatus: f.client.company_status })) return []
  const out: Evaluated[] = []
  for (const rule of REQUIREMENTS) {
    if (!rule.applies(f)) continue
    const mark = marks?.get(rule.key) ?? null
    if (rule.onRecord?.(f)) out.push({ rule, status: 'provided', source: 'record', mark, covered: true })
    else if (met.get(rule.key)?.has(f.client.id)) out.push({ rule, status: 'provided', source: 'evidence', mark, covered: true })
    else if (mark) out.push({ rule, status: mark.status, source: 'mark', mark, covered: false })
    else out.push({ rule, status: 'missing', source: null, mark: null, covered: false })
  }
  return out
}

const requirementOf = (r: RequirementRule): Requirement => ({ key: r.key, label: r.label, reason: r.reason })

const STATUS_ORDER: Record<ClientGapItem['status'], number> = { missing: 0, waived: 1, provided: 2 }

function toItems(list: Evaluated[]): ClientGapItem[] {
  return list
    .map((e) => ({
      ...requirementOf(e.rule),
      status: e.status,
      source: e.source,
      markReason: e.source === 'mark' ? (e.mark?.reason ?? null) : null,
      markedBy: e.source === 'mark' ? (e.mark?.marked_by_name ?? null) : null,
      markedAt: e.source === 'mark' ? (e.mark?.updated_at ?? null) : null
    }))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
}

function liveRows(db: Db, scope?: { sql: string; params: unknown[] }): ClientFactsRow[] {
  const s = scope ?? { sql: '1 = 1', params: [] }
  return db.prepare(`SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE ${liveClientsSql('c')} AND ${s.sql} ORDER BY c.name COLLATE NOCASE, c.id`).all(...s.params) as ClientFactsRow[]
}

export const CHECKED_AT = { group: 'compliance', key: 'onboardingCheckedAt' } as const

/** Every current client the person may see that is still missing something. */
export function gapsWorklist(db: Db, actor: Actor): GapsWorklist {
  const rows = liveRows(db, clientScopeSql(actor, 'c'))
  const ids = rows.map((r) => r.id)
  const facts = loadFacts(db, rows)
  const marks = marksFor(db, ids)
  const met = evidenceFor(db, ids)
  const out: GapClientRow[] = []
  const counts = new Map<string, number>()
  const people = new Map<number, PersonRef>()
  let gaps = 0
  for (const row of rows) {
    const list = evaluate(facts.get(row.id)!, marks.get(row.id), met)
    const missing = list.filter((e) => e.status === 'missing').map((e) => requirementOf(e.rule))
    if (missing.length === 0) continue
    gaps += missing.length
    for (const m of missing) counts.set(m.key, (counts.get(m.key) ?? 0) + 1)
    const assignee = row.assigned_to !== null && row.assignee_name !== null ? { id: row.assigned_to, name: row.assignee_name } : null
    if (assignee) people.set(assignee.id, assignee)
    out.push({ client: { ...deadlineClient(row as unknown as Record<string, unknown>), status: row.status }, assignee, gaps: missing, applies: list.length })
  }
  const requirements = REQUIREMENTS.filter((r) => counts.has(r.key))
    .map((r) => ({ ...requirementOf(r), clients: counts.get(r.key) ?? 0 }))
    .sort((a, b) => b.clients - a.clients || a.label.localeCompare(b.label, 'en-GB'))
  return {
    rows: out,
    requirements,
    totals: { gaps, clientsWithGaps: out.length, clientsChecked: rows.length },
    checkedAt: getSetting<string>(db, CHECKED_AT.group, CHECKED_AT.key) ?? null,
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'))
  }
}

/** Every requirement that applies to one client, with how each is met. */
export function clientGaps(db: Db, actor: Actor, clientId: number): ClientGaps {
  assertClientAccess(db, actor, clientId)
  const row = clientFactsRow(db, clientId)
  if (!row) throw notFound('That client no longer exists.')
  const noLonger = isNoLongerClient({ status: row.status, companyStatus: row.company_status })
  const list = noLonger ? [] : evaluate(loadFacts(db, [row]).get(clientId)!, marksFor(db, [clientId]).get(clientId), evidenceFor(db, [clientId]))
  return { client: deadlineClient(row as unknown as Record<string, unknown>), items: toItems(list), noLonger }
}

/** What is asked of each of these clients and how it is met, whoever is asking: for the checklist of a client being onboarded (src/main/intake/onboarding/). */
export function gapsOf(db: Db, clientIds: readonly number[]): Map<number, ClientGapItem[]> {
  const rows = clientIds.map((id) => clientFactsRow(db, id)).filter((row): row is ClientFactsRow => row !== undefined && row !== null)
  const ids = rows.map((r) => r.id)
  const facts = loadFacts(db, rows)
  const marks = marksFor(db, ids)
  const met = evidenceFor(db, ids)
  return new Map(ids.map((id) => [id, toItems(evaluate(facts.get(id)!, marks.get(id), met))]))
}

// ── Marking by hand ─────────────────────────────────────────────────────────

export function markGap(db: Db, actor: Actor, req: MarkGapInput | undefined, now: Date): ClientGaps {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const key = requiredText(body.requirement, 'requirement', 'The requirement', { max: 60 })
  const rule = RULE_BY_KEY.get(key)
  if (!rule) throw invalid('That isn’t one of the onboarding requirements.', 'requirement')
  const status = oneOf(body.status, ['provided', 'waived'] as const, 'status', 'Provided or waived')
  const reason = status === 'waived' ? requiredText(body.reason, 'reason', 'Why it isn’t needed', { max: 500 }) : optionalText(body.reason, 'reason', 'The note', { max: 500 })
  return db.transaction((): ClientGaps => {
    const row = clientFactsRow(db, clientId)
    if (!row) throw notFound('That client no longer exists.')
    if (isNoLongerClient({ status: row.status, companyStatus: row.company_status })) throw conflict(`The practice no longer acts for ${row.name}, so nothing is asked of them.`)
    const item = evaluate(loadFacts(db, [row]).get(clientId)!, marksFor(db, [clientId]).get(clientId), evidenceFor(db, [clientId])).find((e) => e.rule.key === key)
    if (!item) throw invalid(`“${rule.label}” isn’t asked of this client: it doesn’t apply to ${aType(row.type)} with these services.`, 'requirement')
    if (item.covered) throw conflict(`“${rule.label}” is already on ${row.name}’s record, so there’s nothing to mark.`)
    const at = now.toISOString()
    const before = item.mark ? { status: item.mark.status, reason: item.mark.reason } : null
    db.prepare(
      `INSERT INTO onboarding_marks (client_id, requirement, status, reason, marked_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (client_id, requirement) DO UPDATE SET status = excluded.status, reason = excluded.reason, marked_by = excluded.marked_by, updated_at = excluded.updated_at`
    ).run(clientId, key, status, reason, actor.id, at, at)
    recordChange(
      db,
      actor,
      {
        action: 'onboarding.mark',
        entity: 'onboarding_gap',
        entityId: `${clientId}:${key}`,
        clientId,
        summary: status === 'provided' ? `Marked “${rule.label}” as provided for ${row.name}` : `Waived “${rule.label}” for ${row.name}: ${reason}`,
        before,
        after: { requirement: key, status, reason }
      },
      now
    )
    return clientGaps(db, actor, clientId)
  })()
}

export function unmarkGap(db: Db, actor: Actor, req: { clientId: number; requirement: string } | undefined, now: Date): ClientGaps {
  const body = record(req)
  const clientId = requiredId(body.clientId, 'clientId', 'The client')
  assertClientAccess(db, actor, clientId)
  const key = requiredText(body.requirement, 'requirement', 'The requirement', { max: 60 })
  return db.transaction((): ClientGaps => {
    const mark = db.prepare('SELECT status, reason FROM onboarding_marks WHERE client_id = ? AND requirement = ?').get(clientId, key) as { status: string; reason: string | null } | undefined
    if (!mark) throw notFound('That mark has already gone.')
    const name = (db.prepare('SELECT name FROM clients WHERE id = ?').get(clientId) as { name: string } | undefined)?.name ?? 'the client'
    db.prepare('DELETE FROM onboarding_marks WHERE client_id = ? AND requirement = ?').run(clientId, key)
    recordChange(
      db,
      actor,
      { action: 'onboarding.unmark', entity: 'onboarding_gap', entityId: `${clientId}:${key}`, clientId, summary: `Took back the mark on “${requirementLabel(key)}” for ${name}`, before: mark },
      now
    )
    return clientGaps(db, actor, clientId)
  })()
}

// ── Tidying the marks ───────────────────────────────────────────────────────

/** Drops the marks the record (or evidence) now covers, for these clients; returns how many. */
function settle(db: Db, rows: readonly ClientFactsRow[], actor: Actor | SystemActor | null, now: Date): number {
  if (rows.length === 0) return 0
  const ids = rows.map((r) => r.id)
  const marks = marksFor(db, ids)
  if (marks.size === 0) return 0
  const withMarks = rows.filter((r) => marks.has(r.id))
  const facts = loadFacts(db, withMarks)
  const met = evidenceFor(db, withMarks.map((r) => r.id))
  const drop = db.prepare('DELETE FROM onboarding_marks WHERE id = ?')
  let dropped = 0
  for (const row of withMarks) {
    const covered = evaluate(facts.get(row.id)!, marks.get(row.id), met).filter((e) => e.covered && e.mark)
    if (covered.length === 0) continue
    for (const e of covered) drop.run(e.mark!.id)
    dropped += covered.length
    recordChange(
      db,
      actor,
      {
        action: 'onboarding.settle',
        entity: 'client',
        entityId: row.id,
        clientId: row.id,
        summary: `${row.name}’s record now has ${covered.map((e) => `“${e.rule.label}”`).join(', ')}, so the mark${covered.length === 1 ? ' made by hand was' : 's made by hand were'} dropped`,
        before: covered.map((e) => ({ requirement: e.rule.key, status: e.mark!.status, reason: e.mark!.reason }))
      },
      now
    )
  }
  return dropped
}

/** After a change to a client: marks its record now covers are dropped, so clearing the field later flags it again. */
export function settleClientMarks(db: Db, clientId: number, ctx: { actor: Actor | SystemActor | null; now: Date }): number {
  const row = clientFactsRow(db, clientId)
  return row ? settle(db, [row], ctx.actor, ctx.now) : 0
}

/**
 * Recheck all clients: the marks of every current client the person may see
 * tidied (a member of staff: the clients assigned to them, so nothing is
 * changed or recorded in their name about anyone else's), and the figures
 * for those clients. Only a recheck that covers every client (a manager's
 * or a partner's) notes the time every client was last checked.
 */
export function recheckGaps(db: Db, actor: Actor, now: Date): RecheckGapsResult {
  const started = Date.now()
  return db.transaction((): RecheckGapsResult => {
    const rows = liveRows(db, clientScopeSql(actor, 'c'))
    const settled = settle(db, rows, actor, now)
    const checkedAt = now.toISOString()
    if (seesAllClients(actor)) setSetting(db, CHECKED_AT.group, CHECKED_AT.key, checkedAt, actor.id)
    const list = gapsWorklist(db, actor)
    recordChange(
      db,
      actor,
      {
        action: 'onboarding.recheck',
        entity: 'onboarding',
        summary: `Rechecked the onboarding gaps of ${rows.length.toLocaleString('en-GB')} current clients`,
        after: { clients: rows.length, marks_dropped: settled }
      },
      now
    )
    return { ...list.totals, marksSettled: settled, checkedAt, ms: Date.now() - started }
  })()
}
