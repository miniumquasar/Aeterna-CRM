/**
 * AML checks: customer due diligence, periodic and triggered reviews, one
 * row each, the newest giving the client's standing. Owned by the aml
 * domain.
 *
 *   saving       a high-risk check can't be saved without enhanced due
 *                diligence done and what was done; a PEP or a sanctions
 *                match makes the client high risk; the review date comes
 *                from the risk level (12, 24 or 36 months) unless given;
 *                the ID document number is sealed and never sent back
 *                (aml.reveal shows it, and records that).
 *   keeping      a record the practice must keep: it stops the client being
 *                deleted, the person who checked can't be removed, and only
 *                a partner deletes a check, once five years have passed
 *                since the relationship ended.
 *   scoping      staff see and change only their own clients' checks.
 *   evidence     a verified latest check answers the 'aml_check' onboarding
 *                requirement (cddProvided).
 *   reminders    reviewNotices() raises a notification for each review
 *                overdue or due within 30 days, to the person who looks
 *                after the client (managers when nobody does); recording a
 *                new check marks it done.
 */
import type { PersonRef } from '@shared/contracts/clients'
import {
  AML_CHECK_KINDS,
  AML_CHECK_KIND_LABELS,
  AML_LIST_FILTERS,
  AML_STATES,
  AML_STATE_LABELS,
  CDD_OUTCOMES,
  CDD_OUTCOME_LABELS,
  CDD_SATISFIED,
  ID_EVIDENCE_LABELS,
  ID_EVIDENCE_TYPES,
  PEP_OUTCOMES,
  REVIEW_SOON_DAYS,
  RISK_LEVELS,
  RISK_LEVEL_LABELS,
  SANCTIONS_OUTCOMES,
  SCREENING_NEEDS_EDD,
  VERIFICATION_METHODS,
  amlStateFor,
  idExpiredOn,
  retentionEndsOn,
  reviewDateFor,
  reviewDueWords,
  type AmlCheck,
  type AmlCheckKind,
  type AmlClient,
  type AmlClientRow,
  type AmlLatestSummary,
  type AmlList,
  type AmlListFilter,
  type AmlListQuery,
  type AmlRetention,
  type AmlRevealResult,
  type AmlSaveResult,
  type AmlStanding,
  type AmlState,
  type AmlSummary,
  type CddOutcome,
  type ClientAml,
  type IdEvidenceType,
  type PepOutcome,
  type RiskLevel,
  type SanctionsOutcome,
  type SaveAmlCheckInput,
  type VerificationMethod
} from '@shared/contracts/aml'
import { clientViewSql, noLongerLabel } from '@shared/domain/client-status'
import { compareDates, daysBetween, formatCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { changedFields, recordChange } from '../../access/audit'
import { completeSubject, notify } from '../../access/notify'
import { assertClientAccess, clientScopeSql, requirePartnerToDelete } from '../../access/policy'
import type { Db } from '../../db/connection'
import { UserFacingError, forbidden, invalid, notFound } from '../../ipc/errors'
import { oneOf, optionalBoolean, optionalDate, optionalOneOf, optionalText, record, requiredDate, requiredId } from '../../ipc/input'
import { decryptField, encryptField } from '../../security/field-crypto'

/** The field-crypto context the ID document number is sealed with. */
export const SEALED_ID_NUMBER = 'aml_checks.id_number'

export const LIMITS = { text: 2000, notes: 4000, reference: 100, idNumber: 60 } as const
const DEFAULT_LIMIT = 500
const MAX_LIMIT = 2000

/** The subject a client's review notifications name, so a new check marks them done. */
export const reviewSubjectKey = (clientId: number): string => `aml:review:${clientId}`

const AML_RETENTION_WORDS = 'five years'

interface CheckDbRow {
  id: number
  client_id: number
  kind: AmlCheckKind
  checked_on: string
  risk_level: RiskLevel
  risk_reasons: string | null
  edd_done: number
  edd_notes: string | null
  source_of_funds: string | null
  source_of_wealth: string | null
  id_type: IdEvidenceType | null
  id_number_enc: string | null
  id_expires_on: string | null
  verification_method: VerificationMethod | null
  electronic_check_ref: string | null
  pep_outcome: PepOutcome
  sanctions_outcome: SanctionsOutcome
  outcome: CddOutcome
  review_due_on: string
  notes: string | null
  checked_by: number | null
  created_at: string
  updated_at: string
  client_code: string
  client_name: string
  client_type: string
  client_status: string
  client_company_status: string | null
  checked_by_name: string | null
  updated_by_name: string | null
}

const SELECT_CHECK = `
  SELECT a.*, c.code AS client_code, c.name AS client_name, c.type AS client_type, c.status AS client_status, c.company_status AS client_company_status,
    p.name AS checked_by_name, u.name AS updated_by_name
  FROM aml_checks a
  JOIN clients c ON c.id = a.client_id
  LEFT JOIN users p ON p.id = a.checked_by
  LEFT JOIN users u ON u.id = a.updated_by`

const person = (id: number | null, name: string | null): PersonRef | null => (id !== null && name !== null ? { id, name } : null)

function amlClient(r: { client_id: number; client_code: string; client_name: string; client_type: string; client_status: string; client_company_status: string | null }): AmlClient {
  return {
    id: r.client_id,
    code: r.client_code,
    name: r.client_name,
    type: r.client_type as AmlClient['type'],
    noLonger: noLongerLabel({ status: r.client_status, companyStatus: r.client_company_status })
  }
}

function latestId(db: Db, clientId: number): number | null {
  const row = db.prepare('SELECT id FROM aml_checks WHERE client_id = ? ORDER BY checked_on DESC, id DESC LIMIT 1').get(clientId) as { id: number } | undefined
  return row?.id ?? null
}

function toCheck(r: CheckDbRow, actor: Actor, today: CivilDate, latest: number | null, retention: AmlRetention): AmlCheck {
  return {
    id: r.id,
    client: amlClient(r),
    kind: r.kind,
    kindLabel: AML_CHECK_KIND_LABELS[r.kind],
    checkedOn: r.checked_on,
    riskLevel: r.risk_level,
    riskReasons: r.risk_reasons,
    eddDone: r.edd_done === 1,
    eddNotes: r.edd_notes,
    sourceOfFunds: r.source_of_funds,
    sourceOfWealth: r.source_of_wealth,
    idType: r.id_type,
    idTypeLabel: r.id_type ? ID_EVIDENCE_LABELS[r.id_type] : null,
    idNumber: { set: r.id_number_enc !== null },
    idExpiresOn: r.id_expires_on,
    idExpired: idExpiredOn(r.id_expires_on, today),
    verificationMethod: r.verification_method,
    electronicCheckRef: r.electronic_check_ref,
    pepOutcome: r.pep_outcome,
    sanctionsOutcome: r.sanctions_outcome,
    outcome: r.outcome,
    outcomeLabel: CDD_OUTCOME_LABELS[r.outcome],
    reviewDueOn: r.review_due_on,
    notes: r.notes,
    checkedBy: person(r.checked_by, r.checked_by_name),
    latest: r.id === latest,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    updatedBy: r.updated_by_name,
    can: { edit: true, delete: roleAtLeast(actor.role, 'partner') && retention.deletable }
  }
}

function latestSummary(r: CheckDbRow | null, today: CivilDate): AmlLatestSummary | null {
  if (!r) return null
  return {
    id: r.id,
    kind: r.kind,
    kindLabel: AML_CHECK_KIND_LABELS[r.kind],
    checkedOn: r.checked_on,
    outcome: r.outcome,
    outcomeLabel: CDD_OUTCOME_LABELS[r.outcome],
    riskLevel: r.risk_level,
    pepOutcome: r.pep_outcome,
    sanctionsOutcome: r.sanctions_outcome,
    idType: r.id_type,
    idExpiresOn: r.id_expires_on,
    idExpired: idExpiredOn(r.id_expires_on, today),
    checkedBy: person(r.checked_by, r.checked_by_name)
  }
}

interface ClientStandingRow {
  status: string
  company_status: string | null
  relationship_ended_on: string | null
}

/** What the retention rule says about a client's records on `today`. */
export function retentionFor(c: ClientStandingRow, today: CivilDate): AmlRetention {
  const noLonger = noLongerLabel({ status: c.status, companyStatus: c.company_status }) !== null
  const ended = c.relationship_ended_on
  const keepUntil = noLonger && ended ? retentionEndsOn(ended) : null
  return { noLonger, relationshipEndedOn: ended, keepUntil, deletable: keepUntil !== null && compareDates(keepUntil, today) <= 0 }
}

/** The standing a latest check gives a client. */
export function standingFor(latest: Pick<CheckDbRow, 'outcome' | 'review_due_on' | 'risk_level'> | null, checks: number, today: CivilDate, noLonger: boolean): AmlStanding {
  const state = amlStateFor(latest ? { outcome: latest.outcome, reviewDueOn: latest.review_due_on } : null, today, noLonger)
  return {
    state,
    label: AML_STATE_LABELS[state],
    riskLevel: latest?.risk_level ?? null,
    reviewDueOn: latest?.review_due_on ?? null,
    daysToReview: latest ? daysBetween(today, latest.review_due_on) : null,
    cddDone: latest !== null && CDD_SATISFIED.has(latest.outcome),
    checks
  }
}

function checkRow(db: Db, id: number): CheckDbRow | null {
  return (db.prepare(`${SELECT_CHECK} WHERE a.id = ?`).get(id) as CheckDbRow | undefined) ?? null
}

function checkFor(db: Db, actor: Actor, id: number): CheckDbRow {
  const row = checkRow(db, id)
  if (!row) throw notFound('That AML check is no longer on file.')
  assertClientAccess(db, actor, row.client_id)
  return row
}

function clientStanding(db: Db, clientId: number): ClientStandingRow {
  const row = db.prepare('SELECT status, company_status, relationship_ended_on FROM clients WHERE id = ?').get(clientId) as ClientStandingRow | undefined
  if (!row) throw notFound('That client no longer exists.')
  return row
}

export function getCheck(db: Db, actor: Actor, id: number, now: Date): AmlCheck {
  const row = checkFor(db, actor, id)
  const today = todayInLondon(now)
  return toCheck(row, actor, today, latestId(db, row.client_id), retentionFor(clientStanding(db, row.client_id), today))
}

// ── The practice-wide list ──────────────────────────────────────────────────

interface ClientListRow extends ClientStandingRow {
  id: number
  code: string
  name: string
  trading_name: string | null
  type: string
  assigned_to: number | null
  assignee_name: string | null
  checks: number
  latest_id: number | null
}

const STATE_ORDER: Record<AmlState, number> = Object.fromEntries(AML_STATES.map((s, i) => [s, i])) as Record<AmlState, number>

const words = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

function matchesFilter(row: AmlClientRow, filter: AmlListFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'due':
      return row.standing.state === 'overdue' || row.standing.state === 'due_soon'
    case 'overdue':
      return row.standing.state === 'overdue'
    case 'none':
      return row.standing.state === 'none'
    case 'high':
      return row.standing.riskLevel === 'high'
    case 'not_verified':
      return row.standing.state === 'not_verified' || row.standing.state === 'pending'
  }
}

/** Every client the actor may see, with its latest check, in the view asked for. */
function clientRows(db: Db, actor: Actor, view: 'current' | 'no_longer' | 'all', today: CivilDate): AmlClientRow[] {
  const scope = clientScopeSql(actor, 'c')
  const rows = db
    .prepare(
      `SELECT c.id, c.code, c.name, c.trading_name, c.type, c.status, c.company_status, c.assigned_to, c.relationship_ended_on, u.name AS assignee_name,
         (SELECT count(*) FROM aml_checks x WHERE x.client_id = c.id) AS checks,
         (SELECT x.id FROM aml_checks x WHERE x.client_id = c.id ORDER BY x.checked_on DESC, x.id DESC LIMIT 1) AS latest_id
       FROM clients c
       LEFT JOIN users u ON u.id = c.assigned_to
       WHERE ${scope.sql} AND ${clientViewSql(view, 'c')}
       ORDER BY c.name COLLATE NOCASE, c.id`
    )
    .all(...scope.params) as ClientListRow[]
  const latestById = new Map<number, CheckDbRow>()
  const ids = rows.map((r) => r.latest_id).filter((id): id is number => id !== null)
  for (let i = 0; i < ids.length; i += 500) {
    const slice = ids.slice(i, i + 500)
    for (const r of db.prepare(`${SELECT_CHECK} WHERE a.id IN (${slice.map(() => '?').join(', ')})`).all(...slice) as CheckDbRow[]) latestById.set(r.id, r)
  }
  return rows.map((c) => {
    const latest = c.latest_id === null ? null : (latestById.get(c.latest_id) ?? null)
    const retention = retentionFor(c, today)
    return {
      client: { id: c.id, code: c.code, name: c.name, type: c.type as AmlClient['type'], noLonger: noLongerLabel({ status: c.status, companyStatus: c.company_status }) },
      assignee: person(c.assigned_to, c.assignee_name),
      standing: standingFor(latest, c.checks, today, retention.noLonger),
      latest: latestSummary(latest, today),
      retention,
      searchText: words([c.name, c.trading_name ?? '', c.code].join(' '))
    } as AmlClientRow & { searchText: string }
  })
}

export function listAml(db: Db, actor: Actor, req: AmlListQuery | undefined, now: Date): AmlList {
  const body = req ? record(req) : {}
  const today = todayInLondon(now)
  const view = optionalOneOf(body.view, ['current', 'no_longer', 'all'] as const, 'view', 'The view') ?? 'current'
  const filter = optionalOneOf(body.filter, AML_LIST_FILTERS, 'filter', 'The filter') ?? 'all'
  const risk = optionalOneOf(body.risk, RISK_LEVELS, 'risk', 'The risk level')
  const query = words(optionalText(body.search, 'search', 'The search', { max: 200 }) ?? '')
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_LIMIT : Math.min(MAX_LIMIT, requiredId(body.limit, 'limit', 'The number of clients'))
  let assignee: 'me' | 'unassigned' | number | null = null
  if (body.assignee === 'me' || body.assignee === 'unassigned') assignee = body.assignee
  else if (body.assignee !== undefined && body.assignee !== null) assignee = requiredId(body.assignee, 'assignee', 'The person')

  const all = clientRows(db, actor, view, today) as Array<AmlClientRow & { searchText: string }>
  // The search, risk and assignee narrow everything; the filter chips count what is left.
  const narrowed = all.filter((r) => {
    if (query && !query.split(' ').every((q) => r.searchText.includes(q))) return false
    if (risk && r.standing.riskLevel !== risk) return false
    if (assignee === 'me' && r.assignee?.id !== actor.id) return false
    if (assignee === 'unassigned' && r.assignee !== null) return false
    if (typeof assignee === 'number' && r.assignee?.id !== assignee) return false
    return true
  })
  const states = Object.fromEntries(AML_STATES.map((s) => [s, 0])) as Record<AmlState, number>
  const risks = { low: 0, medium: 0, high: 0 } as Record<RiskLevel, number>
  const filters = Object.fromEntries(AML_LIST_FILTERS.map((f) => [f, 0])) as Record<AmlListFilter, number>
  const peopleCount = new Map<number, PersonRef & { count: number }>()
  let mine = 0
  let unassigned = 0
  for (const r of narrowed) {
    states[r.standing.state] += 1
    if (r.standing.riskLevel) risks[r.standing.riskLevel] += 1
    for (const f of AML_LIST_FILTERS) if (matchesFilter(r, f)) filters[f] += 1
    if (r.assignee) {
      const p = peopleCount.get(r.assignee.id) ?? { ...r.assignee, count: 0 }
      p.count += 1
      peopleCount.set(r.assignee.id, p)
      if (r.assignee.id === actor.id) mine += 1
    } else unassigned += 1
  }
  const rows = narrowed
    .filter((r) => matchesFilter(r, filter))
    .sort((a, b) => {
      const order = STATE_ORDER[a.standing.state] - STATE_ORDER[b.standing.state]
      if (order !== 0) return order
      if (a.standing.reviewDueOn && b.standing.reviewDueOn) {
        const d = compareDates(a.standing.reviewDueOn, b.standing.reviewDueOn)
        if (d !== 0) return d
      }
      return a.client.name.localeCompare(b.client.name, 'en-GB', { sensitivity: 'base' })
    })
    .map(({ searchText: _s, ...rest }) => rest)
  return {
    rows: rows.slice(0, limit),
    total: rows.length,
    facets: { states, risks, filters, people: [...peopleCount.values()].sort((a, b) => a.name.localeCompare(b.name, 'en-GB')), mine, unassigned },
    today,
    canDelete: roleAtLeast(actor.role, 'partner')
  }
}

export function amlSummary(db: Db, actor: Actor, now: Date): AmlSummary {
  const today = todayInLondon(now)
  const rows = clientRows(db, actor, 'current', today)
  const count = (state: AmlState): number => rows.filter((r) => r.standing.state === state).length
  return {
    clients: rows.length,
    overdue: count('overdue'),
    dueSoon: count('due_soon'),
    noCheck: count('none'),
    highRisk: rows.filter((r) => r.standing.riskLevel === 'high').length,
    notVerified: count('not_verified') + count('pending'),
    today
  }
}

// ── One client ──────────────────────────────────────────────────────────────

export function clientAml(db: Db, actor: Actor, clientId: number, now: Date): ClientAml {
  assertClientAccess(db, actor, clientId)
  const today = todayInLondon(now)
  const c = db
    .prepare(
      `SELECT c.id AS client_id, c.code AS client_code, c.name AS client_name, c.type AS client_type, c.status AS client_status, c.company_status AS client_company_status,
         c.status, c.company_status, c.relationship_ended_on, c.assigned_to, u.name AS assignee_name
       FROM clients c LEFT JOIN users u ON u.id = c.assigned_to WHERE c.id = ?`
    )
    .get(clientId) as (Parameters<typeof amlClient>[0] & ClientStandingRow & { assigned_to: number | null; assignee_name: string | null }) | undefined
  if (!c) throw notFound('That client no longer exists.')
  const retention = retentionFor(c, today)
  const rows = db.prepare(`${SELECT_CHECK} WHERE a.client_id = ? ORDER BY a.checked_on DESC, a.id DESC`).all(clientId) as CheckDbRow[]
  const latest = rows[0] ?? null
  return {
    client: amlClient(c),
    assignee: person(c.assigned_to, c.assignee_name),
    standing: standingFor(latest, rows.length, today, retention.noLonger),
    checks: rows.map((r) => toCheck(r, actor, today, latest?.id ?? null, retention)),
    retention,
    today,
    canDelete: roleAtLeast(actor.role, 'partner')
  }
}

// ── Saving ──────────────────────────────────────────────────────────────────

const has = (body: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(body, key) && body[key] !== undefined

const FIELD_WORDS: Record<string, string> = {
  kind: 'kind of check',
  checked_on: 'date checked',
  risk_level: 'risk level',
  risk_reasons: 'risk reasons',
  edd_done: 'enhanced due diligence',
  edd_notes: 'enhanced due diligence notes',
  source_of_funds: 'source of funds',
  source_of_wealth: 'source of wealth',
  id_type: 'ID evidence',
  id_number_enc: 'ID document number',
  id_expires_on: 'ID expiry date',
  verification_method: 'how it was verified',
  electronic_check_ref: 'electronic check reference',
  pep_outcome: 'PEP screening',
  sanctions_outcome: 'sanctions screening',
  outcome: 'outcome',
  review_due_on: 'review date',
  notes: 'notes',
  checked_by: 'who checked'
}

const auditable = (r: CheckDbRow | null): Record<string, unknown> | null =>
  r && {
    client_id: r.client_id,
    kind: r.kind,
    checked_on: r.checked_on,
    risk_level: r.risk_level,
    risk_reasons: r.risk_reasons,
    edd_done: r.edd_done,
    edd_notes: r.edd_notes,
    source_of_funds: r.source_of_funds,
    source_of_wealth: r.source_of_wealth,
    id_type: r.id_type,
    id_number_enc: r.id_number_enc,
    id_expires_on: r.id_expires_on,
    verification_method: r.verification_method,
    electronic_check_ref: r.electronic_check_ref,
    pep_outcome: r.pep_outcome,
    sanctions_outcome: r.sanctions_outcome,
    outcome: r.outcome,
    review_due_on: r.review_due_on,
    notes: r.notes,
    checked_by: r.checked_by
  }

function checker(db: Db, id: number): number {
  const row = db.prepare('SELECT id FROM users WHERE id = ?').get(id) as { id: number } | undefined
  if (!row) throw invalid('That person isn’t in the practice.', 'checkedById')
  return row.id
}

/** Records a check, or changes one. */
export function saveCheck(db: Db, actor: Actor, req: SaveAmlCheckInput | undefined, now: Date): AmlSaveResult {
  const body = record(req)
  const id = body.id === undefined || body.id === null ? null : requiredId(body.id, 'id', 'The AML check')
  const v = record(body.values)
  const today = todayInLondon(now)
  return db.transaction((): AmlSaveResult => {
    const before = id === null ? null : checkFor(db, actor, id)
    const clientId = before ? before.client_id : requiredId(v.clientId, 'clientId', 'The client')
    if (!before) assertClientAccess(db, actor, clientId)
    const values: Record<string, unknown> = {}
    if (!before || has(v, 'kind')) values.kind = oneOf(v.kind, AML_CHECK_KINDS, 'kind', 'The kind of check')
    if (!before || has(v, 'checkedOn')) {
      const on = requiredDate(v.checkedOn, 'checkedOn', 'The date of the check')
      if (compareDates(on, today) > 0) throw invalid('The date of the check can’t be in the future.', 'checkedOn')
      values.checked_on = on
    }
    if (!before || has(v, 'riskLevel')) values.risk_level = oneOf(v.riskLevel, RISK_LEVELS, 'riskLevel', 'The risk level')
    if (!before || has(v, 'riskReasons')) values.risk_reasons = optionalText(v.riskReasons, 'riskReasons', 'The risk reasons', { max: LIMITS.text })
    if (!before || has(v, 'eddDone')) values.edd_done = optionalBoolean(v.eddDone, 'eddDone', 'Enhanced due diligence') ? 1 : 0
    if (!before || has(v, 'eddNotes')) values.edd_notes = optionalText(v.eddNotes, 'eddNotes', 'What the enhanced due diligence consisted of', { max: LIMITS.text })
    if (!before || has(v, 'sourceOfFunds')) values.source_of_funds = optionalText(v.sourceOfFunds, 'sourceOfFunds', 'The source of funds', { max: LIMITS.text })
    if (!before || has(v, 'sourceOfWealth')) values.source_of_wealth = optionalText(v.sourceOfWealth, 'sourceOfWealth', 'The source of wealth', { max: LIMITS.text })
    if (!before || has(v, 'idType')) values.id_type = optionalOneOf(v.idType, ID_EVIDENCE_TYPES, 'idType', 'The kind of ID evidence')
    if (has(v, 'idNumber') || (!before && v.idNumber !== undefined)) {
      const number = optionalText(v.idNumber, 'idNumber', 'The ID document number', { max: LIMITS.idNumber })
      values.id_number_enc = number === null ? null : encryptField(number, SEALED_ID_NUMBER)
    }
    if (!before || has(v, 'idExpiresOn')) values.id_expires_on = optionalDate(v.idExpiresOn, 'idExpiresOn', 'The ID expiry date')
    if (!before || has(v, 'verificationMethod')) values.verification_method = optionalOneOf(v.verificationMethod, VERIFICATION_METHODS, 'verificationMethod', 'How it was verified')
    if (!before || has(v, 'electronicCheckRef')) values.electronic_check_ref = optionalText(v.electronicCheckRef, 'electronicCheckRef', 'The electronic check reference', { max: LIMITS.reference })
    if (!before || has(v, 'pepOutcome')) values.pep_outcome = v.pepOutcome === undefined || v.pepOutcome === null ? 'not_checked' : oneOf(v.pepOutcome, PEP_OUTCOMES, 'pepOutcome', 'The PEP screening outcome')
    if (!before || has(v, 'sanctionsOutcome')) {
      values.sanctions_outcome = v.sanctionsOutcome === undefined || v.sanctionsOutcome === null ? 'not_checked' : oneOf(v.sanctionsOutcome, SANCTIONS_OUTCOMES, 'sanctionsOutcome', 'The sanctions screening outcome')
    }
    if (!before || has(v, 'outcome')) values.outcome = oneOf(v.outcome, CDD_OUTCOMES, 'outcome', 'The outcome')
    if (!before || has(v, 'notes')) values.notes = optionalText(v.notes, 'notes', 'The notes', { max: LIMITS.notes })
    if (!before || has(v, 'checkedById')) values.checked_by = v.checkedById === undefined || v.checkedById === null ? actor.id : checker(db, requiredId(v.checkedById, 'checkedById', 'The person'))

    const after = (key: keyof CheckDbRow): unknown => (has(values, key) ? values[key] : before?.[key])
    const risk = after('risk_level') as RiskLevel
    const checkedOn = after('checked_on') as CivilDate
    const pep = after('pep_outcome') as PepOutcome
    const sanctions = after('sanctions_outcome') as SanctionsOutcome
    const outcome = after('outcome') as CddOutcome
    const idExpires = after('id_expires_on') as CivilDate | null

    if (SCREENING_NEEDS_EDD(pep, sanctions) && risk !== 'high') {
      throw invalid('A politically exposed person or a sanctions match makes the client high risk: set the risk level to High and record the enhanced due diligence.', 'riskLevel')
    }
    if (risk === 'high') {
      if (after('edd_done') !== 1) throw invalid('A high-risk client needs enhanced due diligence before the check can be saved. Tick it and say what was done.', 'eddDone')
      if (!after('edd_notes')) throw invalid('Say what the enhanced due diligence consisted of (the extra evidence and the source of funds and wealth).', 'eddNotes')
    }
    if (idExpires && outcome === 'verified' && compareDates(idExpires, checkedOn) < 0) {
      throw invalid('The ID evidence had run out before the check: use evidence that was in date, or record the outcome as not verified.', 'idExpiresOn')
    }
    if (!before || has(v, 'reviewDueOn') || has(values, 'risk_level') || has(values, 'checked_on')) {
      const given = has(v, 'reviewDueOn') ? optionalDate(v.reviewDueOn, 'reviewDueOn', 'The review date') : null
      const review = given ?? (before && !has(values, 'risk_level') && !has(values, 'checked_on') ? before.review_due_on : reviewDateFor(checkedOn, risk))
      if (compareDates(review, checkedOn) <= 0) throw invalid('The review date must be after the date of the check.', 'reviewDueOn')
      values.review_due_on = review
    }

    const at = now.toISOString()
    let rowId: number
    if (before) {
      const changes = Object.fromEntries(Object.entries(values).filter(([k, val]) => (before as unknown as Record<string, unknown>)[k] !== val))
      if (Object.keys(changes).length === 0) {
        const unchanged = toCheck(before, actor, today, latestId(db, clientId), retentionFor(clientStanding(db, clientId), today))
        return { check: unchanged, note: null }
      }
      const cols = Object.keys(changes)
      db.prepare(`UPDATE aml_checks SET ${cols.map((c) => `${c} = @${c}`).join(', ')}, updated_at = @__at, updated_by = @__by WHERE id = @__id`).run({ ...changes, __at: at, __by: actor.id, __id: before.id })
      rowId = before.id
    } else {
      const all = { ...values, client_id: clientId, created_at: at, updated_at: at, created_by: actor.id, updated_by: actor.id }
      const cols = Object.keys(all)
      rowId = Number(db.prepare(`INSERT INTO aml_checks (${cols.join(', ')}) VALUES (${cols.map((c) => `@${c}`).join(', ')})`).run(all).lastInsertRowid)
    }
    const saved = checkRow(db, rowId)!
    const label = AML_CHECK_KIND_LABELS[saved.kind].toLowerCase()
    const changes = changedFields(auditable(before), auditable(saved))
    recordChange(
      db,
      actor,
      {
        action: before ? 'aml.update' : 'aml.create',
        entity: 'aml_check',
        entityId: rowId,
        clientId,
        summary: before
          ? `Changed the ${label} of ${saved.client_name} (${Object.keys(changes)
              .map((k) => FIELD_WORDS[k] ?? k)
              .join(', ')})`
          : `Recorded ${saved.kind === 'cdd' ? 'customer due diligence' : `a ${label}`} for ${saved.client_name}: ${RISK_LEVEL_LABELS[saved.risk_level].toLowerCase()} risk, ${CDD_OUTCOME_LABELS[saved.outcome].toLowerCase()}`,
        before: auditable(before),
        after: auditable(saved)
      },
      now
    )
    const latest = latestId(db, clientId)
    let note: string | null = null
    if (latest === rowId) {
      if (CDD_SATISFIED.has(saved.outcome)) completeSubject(db, reviewSubjectKey(clientId), now)
      note = `Next review ${reviewDueWords(saved.review_due_on, today).charAt(0).toLowerCase()}${reviewDueWords(saved.review_due_on, today).slice(1)}, on ${formatCivilDate(saved.review_due_on)}.`
    } else note = 'An earlier check: the client’s standing still comes from the latest one.'
    return { check: toCheck(saved, actor, today, latest, retentionFor(clientStanding(db, clientId), today)), note }
  })()
}

/** Partners only, and only once five years have passed since the relationship ended. */
export function deleteCheck(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): void {
  requirePartnerToDelete(actor, 'an AML check')
  const id = requiredId(record(req).id, 'id', 'The AML check')
  const today = todayInLondon(now)
  db.transaction(() => {
    const before = checkFor(db, actor, id)
    const retention = retentionFor(clientStanding(db, before.client_id), today)
    if (!retention.noLonger) {
      throw forbidden(`AML records are kept while the practice acts for the client and for ${AML_RETENTION_WORDS} after the relationship ends. Mark ${before.client_name} as a former client first.`)
    }
    if (!retention.deletable) {
      throw forbidden(
        retention.keepUntil
          ? `AML records are kept for ${AML_RETENTION_WORDS} after the relationship ends: ${before.client_name}’s can be deleted from ${formatCivilDate(retention.keepUntil)}.`
          : `AML records are kept for ${AML_RETENTION_WORDS} after the relationship ends. Enter the date ${before.client_name}’s relationship ended first.`
      )
    }
    db.prepare('DELETE FROM aml_checks WHERE id = ?').run(id)
    recordChange(
      db,
      actor,
      {
        action: 'aml.delete',
        entity: 'aml_check',
        entityId: id,
        clientId: before.client_id,
        summary: `Deleted the ${AML_CHECK_KIND_LABELS[before.kind].toLowerCase()} of ${before.client_name} made ${formatCivilDate(before.checked_on)}, after the retention period`,
        before: auditable(before)
      },
      now
    )
  })()
}

/** Shows the sealed ID document number, recording who looked. */
export function revealIdNumber(db: Db, actor: Actor, req: { id: number } | undefined, now: Date): AmlRevealResult {
  const id = requiredId(record(req).id, 'id', 'The AML check')
  const row = checkFor(db, actor, id)
  if (!row.id_number_enc) return { value: null }
  let value: string
  try {
    value = decryptField(row.id_number_enc, SEALED_ID_NUMBER) ?? ''
  } catch {
    throw new UserFacingError('unavailable', 'The stored ID document number couldn’t be opened with this database’s key. Enter it again to replace it.')
  }
  recordChange(
    db,
    actor,
    {
      action: 'aml.reveal',
      entity: 'aml_check',
      entityId: id,
      clientId: row.client_id,
      summary: `Looked at the ID document number on the ${AML_CHECK_KIND_LABELS[row.kind].toLowerCase()} of ${row.client_name}`,
      after: { shown: 'ID document number' }
    },
    now
  )
  return { value }
}

// ── What the other domains ask ──────────────────────────────────────────────

/** Of these clients, the ones whose latest check verified them (the 'aml_check' onboarding requirement). */
export function cddProvided(db: Db, clientIds: readonly number[]): ReadonlySet<number> {
  const out = new Set<number>()
  if (clientIds.length === 0) return out
  const outcomes = [...CDD_SATISFIED].map((o) => `'${o}'`).join(', ')
  for (let i = 0; i < clientIds.length; i += 500) {
    const slice = clientIds.slice(i, i + 500)
    const rows = db
      .prepare(
        `SELECT a.client_id FROM aml_checks a
         WHERE a.client_id IN (${slice.map(() => '?').join(', ')})
           AND a.id = (SELECT x.id FROM aml_checks x WHERE x.client_id = a.client_id ORDER BY x.checked_on DESC, x.id DESC LIMIT 1)
           AND a.outcome IN (${outcomes})`
      )
      .all(...slice) as Array<{ client_id: number }>
    for (const r of rows) out.add(r.client_id)
  }
  return out
}

/** How many checks are on file for a client (the clients domain's delete check). */
export function countChecks(db: Db, clientId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM aml_checks WHERE client_id = ?').get(clientId) as { n: number }).n
}

/** How many checks name a person as the one who checked (the auth domain's removal check). */
export function countChecksBy(db: Db, userId: number): number {
  return (db.prepare('SELECT count(*) AS n FROM aml_checks WHERE checked_by = ?').get(userId) as { n: number }).n
}

/**
 * Raises a notification for each current client whose review is overdue or
 * due within 30 days (and for each with no check yet after 30 days as a
 * client), to the person who looks after the client, or managers when
 * nobody does. Returns how many were raised or refreshed.
 */
export function reviewNotices(db: Db, now: Date): number {
  const today = todayInLondon(now)
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.assigned_to, a.review_due_on, a.outcome
       FROM clients c
       LEFT JOIN aml_checks a ON a.id = (SELECT x.id FROM aml_checks x WHERE x.client_id = c.id ORDER BY x.checked_on DESC, x.id DESC LIMIT 1)
       WHERE ${clientViewSql('current', 'c')}`
    )
    .all() as Array<{ id: number; name: string; assigned_to: number | null; review_due_on: string | null; outcome: CddOutcome | null }>
  let raised = 0
  for (const c of rows) {
    if (!c.review_due_on || !c.outcome || !CDD_SATISFIED.has(c.outcome)) continue
    const days = daysBetween(today, c.review_due_on)
    if (days > REVIEW_SOON_DAYS) continue
    const overdue = days < 0
    const title = overdue ? `AML review overdue: ${c.name}` : `AML review due ${days === 0 ? 'today' : `in ${days === 1 ? '1 day' : `${days} days`}`}: ${c.name}`
    const body = `The review was due ${formatCivilDate(c.review_due_on)}. Record the review on the client’s AML tab.`
    const who = c.assigned_to !== null ? { recipientId: c.assigned_to } : { audience: 'managers' as const }
    notify(
      db,
      {
        ...who,
        kind: overdue ? 'aml.reviewOverdue' : 'aml.reviewDue',
        severity: overdue ? 'danger' : 'warning',
        title,
        body,
        subjectKey: reviewSubjectKey(c.id),
        dedupeKey: `aml.review:${c.id}:${overdue ? 'overdue' : 'due'}:${c.assigned_to ?? 'managers'}`,
        clientId: c.id,
        route: 'clientFile',
        routeParams: { clientId: c.id, tab: 'aml' }
      },
      now
    )
    raised += 1
  }
  return raised
}
