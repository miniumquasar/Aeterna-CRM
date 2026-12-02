/**
 * Projector: canonical bundle → row intents for the engine.
 *
 * Source-format-agnostic. This is where the app's own rules meet imported
 * data: references are checked with the shared rules (a failing one is
 * kept as entered and flagged by the engine, as everywhere), due dates are
 * set against the statutory rules (the workbook's date is kept, the rule's
 * recorded alongside), the workbook's assignees are matched to the people
 * who sign in, vocabularies are mapped to this schema's, and sealed values
 * are marked for sealing.
 */
import type { VatScheme, VatStagger } from '@shared/contracts/clients'
import { SERVICE_KINDS, VAT_SCHEMES } from '@shared/domain/clients'
import { HELD_RETENTION_DAYS, type ImportDueDateStat, type ImportLeftOut } from '@shared/contracts/import'
import { tableSpec } from '@shared/contracts/import-dictionary'
import { addDays, addMonths, compareDates, daysBetween, formatCivilDate, type CivilDate } from '@shared/domain/dates'
import { CREATE_HORIZON_DAYS, CREATE_LOOKBACK_DAYS } from '@shared/domain/deadline-plan'
import { DEADLINE_KIND_INFO, accountsDue, cisReturnDue, confirmationStatementDue, ct600Due, ctPaymentDue, deadlineOccurrences, p11dDue, payrollYearEndDue, selfAssessmentDue, vatReturnDue, type DeadlineFacts, type DeadlineKind } from '@shared/domain/deadlines'
import type { ReferenceResult } from '@shared/domain/references'
import { checkAccountsOfficeReference, checkAuthenticationCode, checkCompanyNumber, checkLetterCode, checkNino, checkPayeReference, checkUtr, checkVatNumber } from '@shared/domain/references'
import { parseVatStagger } from '@shared/domain/vat-stagger'
import { SEALED, nameKey } from '../../records/clients'
import type { ReferenceEntity } from '../../records/clients/reference-issues'
import type { CanonicalBundle, CanonicalChoice, CanonicalClient, CanonicalIssue, CanonicalPensionScheme, CanonicalPeriod, SourceRef } from './canonical'

export type Scalar = string | number | null
export interface ClientToken {
  $client: string
}
export interface ParentToken {
  $parent: { table: EntityTable; key: string }
}
/** A value to seal with field-crypto under `context` (never written in clear, never in a snapshot). */
export interface SealedToken {
  $sealed: { context: string; value: string }
}
export type CellIn = Scalar | ClientToken | ParentToken | SealedToken

export type EntityTable = 'clients' | 'client_services' | 'client_other_names' | 'client_contacts' | 'client_links' | 'deadlines' | 'payroll_schemes' | 'payroll_scheme_years' | 'pension_schemes' | 'sa_registrations' | 'client_income_sources' | 'data_issues' | 'import_held_rows'

/** Dependency order: parents before children. Commit follows it; undo reverses it. */
export const TABLE_ORDER: readonly EntityTable[] = ['clients', 'client_services', 'client_other_names', 'client_contacts', 'client_links', 'deadlines', 'payroll_schemes', 'payroll_scheme_years', 'pension_schemes', 'sa_registrations', 'client_income_sources', 'data_issues', 'import_held_rows']

/** A reference on a row: checked here, kept as entered, flagged by the engine once the row's id is known. */
export interface IntentReference {
  column: string
  entity: ReferenceEntity
  what: string
  result: ReferenceResult
}

export interface RowIntent {
  table: EntityTable
  key: string
  source: SourceRef
  /** Natural-key columns used to find an existing row when no link is known. */
  match: string[]
  values: Record<string, CellIn>
  /** `sync` = three-way merge on re-import; `insert_only` = never touch an existing row. */
  policy: 'sync' | 'insert_only'
  references?: IntentReference[]
  /**
   * Columns the source may overwrite on a row matched for the first time
   * (normally only blanks are filled), judged on the row as it stands: a
   * generated deadline that the workbook says was filed takes its filing.
   */
  takeOnFirstMatch?: (row: Record<string, Scalar>) => string[]
  /**
   * Why a row found by its natural key (not by an import link) must not take
   * this intent, or null: the intent is then skipped with that reason, never
   * merged into the row nor inserted beside it. A deadline added or changed
   * here by hand keeps its key (07 §36.6, C15.33).
   */
  refuseNaturalMatch?: (row: Record<string, Scalar>) => string | null
  /** 'contact_primary': only one primary contact per client (the row loses the mark when the client has one). */
  adjust?: 'contact_primary'
}

export interface ProjectPerson {
  id: number
  name: string
}

export interface ProjectOptions {
  today: CivilDate
  /** Everyone who can sign in, so the workbook's ASSIGNED_TO names become people. */
  people: readonly ProjectPerson[]
  /** The clients left out on purpose, by the source's own key (07 §5, OD-22): none of their rows is in the projection. */
  omitClientKeys?: readonly string[]
}

export interface Projection {
  intents: RowIntent[]
  findings: CanonicalIssue[]
  dueDates: ImportDueDateStat[]
  /** Resolved periods (due date and basis) for the report's insights. */
  periods: Array<CanonicalPeriod & { dueDate: CivilDate; basis: string }>
  excluded: Array<{ what: string; count: number; reason: string; later?: string }>
  people: { matched: string[]; unknown: string[] }
  /**
   * What leaving the chosen clients out leaves out: the rows dropped, counted
   * per table in dependency order (the clients themselves first). Empty when
   * no client is left out.
   */
  leftOut: { cascade: ImportLeftOut['cascade'] }
}

const client = (key: string): ClientToken => ({ $client: key })
const parent = (table: EntityTable, key: string): ParentToken => ({ $parent: { table, key } })
const sealed = (context: string, value: string): SealedToken => ({ $sealed: { context, value } })
const isClientToken = (v: CellIn): v is ClientToken => typeof v === 'object' && v !== null && '$client' in v
const isParentToken = (v: CellIn): v is ParentToken => typeof v === 'object' && v !== null && '$parent' in v

/** The statutory due date for a period, or null when no rule applies. */
export function ruleDueDate(p: Pick<CanonicalPeriod, 'kind' | 'periodEnd' | 'taxYear' | 'ruleInputs'>): CivilDate | null {
  switch (p.kind) {
    case 'accounts':
      return accountsDue(p.periodEnd, { incorporated: p.ruleInputs.incorporated ?? null })
    case 'confirmation_statement':
      return confirmationStatementDue(p.periodEnd)
    case 'ct600':
      return ct600Due(p.periodEnd)
    case 'ct_payment':
      return ctPaymentDue(p.periodEnd)
    case 'vat_return':
      return vatReturnDue(p.periodEnd)
    case 'self_assessment':
    case 'partnership_return':
    case 'trust_return':
      return p.taxYear ? selfAssessmentDue(p.taxYear) : null
    case 'p11d':
      return p.taxYear ? p11dDue(p.taxYear) : null
    case 'payroll_year_end':
      return p.taxYear ? payrollYearEndDue(p.taxYear) : null
    case 'cis_return':
      return cisReturnDue(p.periodEnd)
    case 'pension_redeclaration':
      return addDays(addMonths(p.periodEnd, 5), -1)
    default:
      return null
  }
}

/**
 * Whether the app's rules will make an open calendar row's deadline
 * themselves, under the same key (kind and period end), so the import can
 * leave the row to them (07 §24 item 5, C6.5; DC-11). They do when the
 * client's facts as imported give that period (a Corporation Tax payment:
 * a company or charity with a running Corporation Tax service and a year
 * end that falls on the period end; a re-declaration: a pension whose
 * duties start date has a re-enrolment date on it), and they add it now:
 * due no more than CREATE_LOOKBACK_DAYS ago, and within CREATE_HORIZON_DAYS
 * or in a period already started. Returns null when they will; otherwise
 * what to add or check before they can, and the row is imported.
 */
export function rulesWontMake(kind: 'ct_payment' | 'pension_redeclaration', periodEnd: CivilDate, c: CanonicalClient, pensions: readonly CanonicalPensionScheme[], today: CivilDate): string | null {
  const facts: DeadlineFacts = {
    type: c.type,
    yearEnd: c.yearEnd ? { month: Number(c.yearEnd.slice(5, 7)), day: Number(c.yearEnd.slice(8, 10)) } : null,
    incorporationDate: c.incorporated,
    companyNumber: c.companyNumber,
    vatStagger: null,
    services: c.services.filter((s) => s.active).map((s) => ({ service: s.service, startsOn: null, endsOn: null })),
    payrollSchemes: [],
    pensions: pensions.map((p, i) => ({ id: i + 1, provider: p.provider, letterCode: p.letterCode, dutiesStartDate: p.dutiesStart, declarationDate: p.declarationDate })),
    sa: null
  }
  const made = deadlineOccurrences(facts, { from: periodEnd, to: periodEnd }).find((o) => o.kind === kind && o.periodEnd === periodEnd)
  if (!made) {
    if (kind === 'pension_redeclaration') {
      if (!pensions.some((p) => p.dutiesStart)) return 'Add the workplace pension, with its duties start date, under Registers, so the app works out the re-declaration deadlines.'
      return `${formatCivilDate(periodEnd)} isn’t a re-enrolment date the duties start date gives. Check the duties start date under Registers.`
    }
    if (c.type !== 'company' && c.type !== 'charity') return 'Corporation Tax deadlines are worked out for companies and charities only. Check the type of client.'
    if (!c.services.some((s) => s.service === 'ct600' && s.active)) return 'Turn on the Corporation Tax service for the client, so the app works out the payment deadlines.'
    if (!c.yearEnd) return 'Add the year end to the client record, so the app works out the payment deadlines.'
    return `${formatCivilDate(periodEnd)} isn’t a period end the year end gives. Check the year end on the client record.`
  }
  const recent = compareDates(made.dueDate, addDays(today, -CREATE_LOOKBACK_DAYS)) >= 0
  if (recent && (compareDates(made.dueDate, addDays(today, CREATE_HORIZON_DAYS)) <= 0 || compareDates(made.opensOn, today) <= 0)) return null
  return recent ? 'The period hasn’t started, so the app doesn’t add its deadline yet; this one is kept as the workbook has it.' : `It was due ${formatCivilDate(made.dueDate)}, longer ago than the app adds deadlines for. Mark it done once it is.`
}

/** Obligations where the statute, not a register, defines the date. */
const RULE_AUTHORITATIVE = new Set<DeadlineKind>(['ct600', 'ct_payment', 'vat_return', 'self_assessment', 'p11d', 'payroll_year_end', 'pension_redeclaration'])

/**
 * The source's VAT stagger, read by the one stagger parser (C6.1). Only a
 * value that names one stagger sets it; anything else is kept in the
 * client's notes. The master workbook's adapter has already settled it from
 * the client's own VAT period ends and the STAGGER text (C6.2), raising
 * vat_stagger_unreadable or vat_stagger_conflict where they don't give one,
 * so it arrives as a stagger or null.
 */
function vatStagger(raw: string | null): VatStagger | null {
  const reading = parseVatStagger(raw)
  return reading?.kind === 'stagger' ? reading.stagger : null
}

function vatScheme(raw: string | null): VatScheme | null {
  if (!raw) return null
  const t = raw.trim().toLowerCase().replace(/[^a-z]+/g, '_')
  if ((VAT_SCHEMES as readonly string[]).includes(t)) return t as VatScheme
  if (/flat/.test(t)) return 'flat_rate'
  if (/cash/.test(t)) return 'cash_accounting'
  if (/annual/.test(t)) return 'annual_accounting'
  if (/standard|normal|invoice/.test(t)) return 'standard'
  return null
}

const serviceFrequency = (service: string): string => SERVICE_KINDS.find((s) => s.key === service)?.frequency ?? 'annual'

/** The workbook's ASSIGNED_TO names matched to people who sign in, by name ('Pat Partner', 'pat partner', 'PAT PARTNER' all match). */
function peopleMatcher(people: readonly ProjectPerson[]): (name: string | null) => number | null {
  const byKey = new Map<string, number>()
  for (const p of people) byKey.set(nameKey(p.name), p.id)
  return (name) => {
    if (!name) return null
    const k = nameKey(name)
    return byKey.get(k) ?? byKey.get(name.trim().toLowerCase()) ?? null
  }
}

/**
 * Open imported rows due more than this many days before the import day come in
 * as history (`historic = 1`), not as overdue work (OD-41: N = 90; C6.13).
 */
export const HISTORY_AFTER_DAYS = 90

/**
 * How many days after the import a held email address or login is kept for
 * attribution before it is deleted: the import contract's one number (OD-20;
 * 07 §7.4), which the screen and the import.heldExpiry job read too.
 */
export { HELD_RETENTION_DAYS }

/** The field-crypto context of a held row's sealed value (07 §7.1). */
export const HELD_PAYLOAD_CONTEXT = 'import_held_rows.payload'

type ValueChoice = Extract<CanonicalChoice, { of: 'value' }>
interface ChoiceColumn {
  table: EntityTable
  column: string
  /** The check that writes a value as the column holds it, or null when it is kept as read. */
  check: ((raw: string) => ReferenceResult) | null
}

/**
 * Where each client field the source may give two values for is kept, as the
 * clients projection above writes it. Null for a sealed field (the NINO and
 * the authentication code): its values are never written in clear, so the
 * issue offers no one-click fix and the person corrects it on the client file.
 */
const CLIENT_CHOICE_COLUMNS: Record<Extract<ValueChoice, { record: 'client' }>['field'], ChoiceColumn | null> = {
  utr: { table: 'clients', column: 'utr', check: checkUtr },
  ctUtr: { table: 'clients', column: 'ct_utr', check: checkUtr },
  vatNumber: { table: 'clients', column: 'vat_number', check: checkVatNumber },
  payeRef: { table: 'clients', column: 'paye_ref', check: checkPayeReference },
  accountsOfficeRef: { table: 'clients', column: 'accounts_office_ref', check: checkAccountsOfficeReference },
  nino: null,
  authCode: null
}

function choiceColumn(c: ValueChoice): ChoiceColumn | null {
  switch (c.record) {
    case 'client':
      return CLIENT_CHOICE_COLUMNS[c.field]
    case 'contact':
      return { table: 'client_contacts', column: 'ch_personal_code', check: null }
    case 'payroll_scheme':
      return { table: 'payroll_schemes', column: 'accounts_office_ref', check: checkAccountsOfficeReference }
  }
}

/**
 * A choose-a-value issue's two values as `data_issues.params_json` (07 §9
 * row 5; 05 §6.5.2), so the register can apply the other in one step. For
 * `conflicting_value`: the table and column, and the value kept and the
 * other, each as the column holds it; the row is the issue's client's own,
 * or the client's contact or PAYE scheme holding `kept`. For
 * `due_date_differs_from_rule`: the workbook's date, which was kept, and the
 * rule's. Null for every other issue and for a sealed value.
 */
function issueParams(choice: CanonicalChoice | undefined): string | null {
  if (!choice) return null
  if (choice.of === 'due_date') return JSON.stringify({ workbook: choice.workbook, rule: choice.rule })
  const at = choiceColumn(choice)
  if (!at) return null
  const held = (raw: string): string => (at.check ? at.check(raw).value : raw)
  return JSON.stringify({ table: at.table, column: at.column, kept: held(choice.kept), other: held(choice.other) })
}

export function project(bundle: CanonicalBundle, opts: ProjectOptions): Projection {
  const intents: RowIntent[] = []
  const findings: CanonicalIssue[] = []
  const stats = new Map<DeadlineKind, ImportDueDateStat>()
  const excluded: Projection['excluded'] = []
  const add = (i: Omit<RowIntent, 'policy'> & { policy?: RowIntent['policy'] }): void => {
    intents.push({ policy: 'sync', ...i })
  }
  const personFor = peopleMatcher(opts.people)
  const peopleMatched = new Set<string>()
  const peopleUnknown = new Set<string>()
  const assignee = (name: string | null): number | null => {
    if (!name) return null
    const id = personFor(name)
    if (id === null) peopleUnknown.add(name)
    else peopleMatched.add(name)
    return id
  }
  const omitted = new Set(opts.omitClientKeys ?? [])
  /**
   * Whether a row belongs to a client left out on purpose (07 §5). Its intent
   * is still made, so that what leaving the client out also leaves out can be
   * counted before it is dropped, but it is in none of the report's figures.
   */
  const isLeftOut = (clientKey: string | null): boolean => clientKey !== null && omitted.has(clientKey)

  const live = new Map(bundle.clients.map((c) => [c.key, !['former_client', 'ceased', 'dissolved'].includes(c.status) && c.companyStatus !== 'dissolved']))

  // ── Periods: resolve due dates first ────────────────────────────────────
  let historic = 0
  const resolved: Projection['periods'] = []
  for (const p of bundle.periods) {
    const rule = ruleDueDate(p)
    const src = p.sourceDueDate
    const basisKind = src && rule ? (src === rule ? 'source_matches_rule' : 'source_differs_from_rule') : src ? 'source' : rule ? 'rule' : null
    const out = isLeftOut(p.clientKey)
    if (!out) {
      const s = stats.get(p.kind) ?? { kind: p.kind, label: DEADLINE_KIND_INFO[p.kind].label, rule: 0, sourceMatchesRule: 0, sourceDiffersFromRule: 0, sourceOnly: 0, none: 0 }
      if (basisKind === 'rule') s.rule += 1
      else if (basisKind === 'source_matches_rule') s.sourceMatchesRule += 1
      else if (basisKind === 'source_differs_from_rule') s.sourceDiffersFromRule += 1
      else if (basisKind === 'source') s.sourceOnly += 1
      else s.none += 1
      stats.set(p.kind, s)
    }
    const dueDate = src ?? rule
    // An open period due more than HISTORY_AFTER_DAYS before the import day comes in as
    // history too (OD-41, C6.13; DC-6): old open rows are not overdue work.
    const archived = p.archived || (p.status === 'open' && dueDate !== null && daysBetween(dueDate, opts.today) > HISTORY_AFTER_DAYS)
    if (src && rule && basisKind === 'source_differs_from_rule' && RULE_AUTHORITATIVE.has(p.kind) && !archived && live.get(p.clientKey)) {
      findings.push({
        key: `due_rule:${p.key}`,
        source: p.source,
        clientKey: p.clientKey,
        severity: 'warning',
        kind: 'due_date_differs_from_rule',
        entity: 'deadline',
        field: 'due_date',
        title: `${DEADLINE_KIND_INFO[p.kind].label} for the period ending ${formatCivilDate(p.periodEnd)}: the workbook says due ${formatCivilDate(src)}, the statutory rule gives ${formatCivilDate(rule)}`,
        detail: 'The workbook’s date was kept. Confirm the period end and the due date.',
        status: 'open',
        resolvedAt: null,
        waivedReason: null,
        choice: { of: 'due_date', workbook: src, rule }
      })
    }
    // An archived, open period comes in as history (OD-21 (b)): open, outcome unknown, hidden from the worklist.
    if (archived && p.status === 'open' && !out) historic += 1
    if (!dueDate) {
      findings.push({ key: `no_due:${p.key}`, source: p.source, clientKey: p.clientKey, severity: 'warning', kind: 'missing_input', entity: 'deadline', field: 'DUE_DATE', title: `${DEADLINE_KIND_INFO[p.kind].label} for the period ending ${formatCivilDate(p.periodEnd)} has no due date and no rule to work one out, so it was not imported`, detail: 'Add the due date in the workbook.', status: 'open', resolvedAt: null, waivedReason: null })
      continue
    }
    const where = `the master workbook (${p.source.sheet} ${p.source.id})`
    const basis =
      basisKind === 'rule'
        ? `Worked out from the statutory rule for ${where}: ${DEADLINE_KIND_INFO[p.kind].label.toLowerCase()} for the period ending ${formatCivilDate(p.periodEnd)}.`
        : basisKind === 'source_matches_rule'
          ? `Recorded in ${where}, and the statutory rule agrees.`
          : basisKind === 'source_differs_from_rule'
            ? `Recorded in ${where}; the statutory rule would give ${formatCivilDate(rule)}.`
            : `Recorded in ${where}; no rule applies.`
    resolved.push({ ...p, archived, dueDate, basis })
  }
  if (historic) {
    excluded.push({
      what: 'Historic periods',
      count: historic,
      reason: `Imported as history on each client’s file, hidden from the worklist: register rows the workbook’s calendar no longer lists as live work, and open rows due more than ${HISTORY_AFTER_DAYS} days before the import, with no filing date, so they don’t show as overdue.`,
      later: 'Each client’s file, under Historic periods: open one as live work there if it still needs doing'
    })
  }

  // ── Clients ─────────────────────────────────────────────────────────────
  const refOf = (column: string, entity: ReferenceEntity, what: string, result: ReferenceResult | null): IntentReference | null => (result ? { column, entity, what, result } : null)
  for (const c of bundle.clients) {
    const references: IntentReference[] = []
    const values: Record<string, CellIn> = {
      legacy_ref: c.key,
      name: c.name,
      type: c.type,
      status: c.status,
      company_status: c.companyStatus,
      incorporation_date: c.incorporated,
      year_end_month: c.yearEnd ? Number(c.yearEnd.slice(5, 7)) : null,
      year_end_day: c.yearEnd ? Number(c.yearEnd.slice(8, 10)) : null,
      vat_stagger: vatStagger(c.vatStagger),
      vat_scheme: vatScheme(c.vatScheme),
      notes: c.notes
    }
    if (c.vatStagger && !values.vat_stagger) values.notes = [values.notes, `VAT periods in the workbook: ${c.vatStagger}`].filter(Boolean).join(' · ')
    if (c.vatScheme && !values.vat_scheme) values.notes = [values.notes, `VAT scheme in the workbook: ${c.vatScheme}`].filter(Boolean).join(' · ')
    if (c.mtdVat !== null) values.mtd_vat = c.mtdVat ? 1 : 0
    const plain: Array<[string, string | null, (raw: string) => ReferenceResult, string]> = [
      ['company_number', c.companyNumber, checkCompanyNumber, 'The company number'],
      ['utr', c.utr, checkUtr, 'The UTR'],
      ['ct_utr', c.ctUtr, checkUtr, 'The Corporation Tax UTR'],
      ['vat_number', c.vatNumber, checkVatNumber, 'The VAT number'],
      ['paye_ref', c.payeRef, checkPayeReference, 'The PAYE reference'],
      ['accounts_office_ref', c.accountsOfficeRef, checkAccountsOfficeReference, 'The Accounts Office reference']
    ]
    for (const [column, raw, check, what] of plain) {
      const result = raw ? check(raw) : null
      values[column] = result?.value ?? null
      const r = refOf(column, 'client', what, result)
      if (r) references.push(r)
    }
    if (c.nino) {
      const result = checkNino(c.nino)
      values.nino_enc = sealed(SEALED.clientNino, result.value)
      references.push({ column: 'nino_enc', entity: 'client', what: 'The National Insurance number', result })
    }
    if (c.authCode) {
      const result = checkAuthenticationCode(c.authCode)
      values.ch_auth_code_enc = sealed(SEALED.clientAuthCode, result.value)
      references.push({ column: 'ch_auth_code_enc', entity: 'client', what: 'The Companies House authentication code', result })
    }
    if (c.code) values.code = c.code
    add({ table: 'clients', key: c.key, source: c.source, match: [], values, references })

    for (const s of c.services) {
      add({ table: 'client_services', key: `${c.key}:svc:${s.service}`, source: c.source, match: ['client_id', 'service'], values: { client_id: client(c.key), service: s.service, frequency: serviceFrequency(s.service), active: s.active ? 1 : 0 } })
    }
    for (const name of c.otherNames) {
      const key = nameKey(name)
      if (!key) continue
      add({ table: 'client_other_names', key: `${c.key}:name:${key}`, source: c.source, match: ['client_id', 'name_key'], values: { client_id: client(c.key), name, name_key: key, kind: 'also_known_as' } })
    }
  }

  // ── Contacts and links ──────────────────────────────────────────────────
  for (const ct of bundle.contacts) {
    const values: Record<string, CellIn> = {
      client_id: client(ct.clientKey),
      name: ct.name,
      role: ct.role,
      position: ct.position,
      phone: ct.phone,
      email: ct.email,
      is_primary: ct.isPrimary ? 1 : 0,
      ch_personal_code: ct.personalCode,
      idv_status: ct.personalCode ? 'code_held' : 'unknown',
      notes: ct.notes
    }
    add({ table: 'client_contacts', key: ct.key, source: ct.source, match: ct.email ? ['client_id', 'email'] : ['client_id', 'name'], values, adjust: 'contact_primary' })
  }
  for (const l of bundle.links) {
    add({ table: 'client_links', key: l.key, source: l.source, match: ['from_client_id', 'to_client_id', 'kind'], values: { from_client_id: client(l.fromClientKey), to_client_id: client(l.toClientKey), kind: l.kind, basis: l.basis } })
  }

  // ── Deadlines ───────────────────────────────────────────────────────────
  for (const p of resolved) {
    const doneOn = p.status === 'filed' ? (p.filedDate ?? p.sourceDueDate ?? p.periodEnd) : null
    const notes = [p.notes, p.statusText ? `Status in the workbook: ${p.statusText}` : null, p.status === 'filed' && !p.filedDate ? 'Marked filed in the workbook without a date; the due date is shown.' : null].filter(Boolean)
    const values: Record<string, CellIn> = {
      client_id: client(p.clientKey),
      kind: p.kind,
      period_end: p.periodEnd,
      period_start: p.periodStart,
      tax_year: p.taxYear,
      source: '',
      title: null,
      due_date: p.dueDate,
      basis: p.basis,
      rule: 'workbook',
      origin: 'imported',
      status: p.status,
      // A left-out client's row is matched to its person, but its name is not listed in the report.
      assignee_id: isLeftOut(p.clientKey) ? personFor(p.assignedTo) : assignee(p.assignedTo),
      done_on: doneOn,
      reference: p.reference,
      not_needed_reason: p.status === 'not_needed' ? 'Not applicable in the master workbook' : null,
      done_at: p.status === 'open' ? null : `${doneOn ?? p.dueDate}T00:00:00.000Z`,
      historic: p.archived && p.status === 'open' ? 1 : 0,
      note: notes.length ? notes.join(' · ') : null
    }
    add({
      table: 'deadlines',
      key: p.key,
      source: p.source,
      match: ['client_id', 'kind', 'period_end', 'source'],
      values,
      takeOnFirstMatch: (row) => (row.origin === 'generated' && row.status === 'open' && p.status !== 'open' ? ['status', 'done_on', 'done_at', 'not_needed_reason', 'note', 'basis', 'rule', 'origin'] : []),
      refuseNaturalMatch: (row) => (row.origin === 'manual' ? 'a deadline added or changed here by hand already holds its period, so it is kept as it is' : null)
    })
  }

  // ── Payroll and pensions ────────────────────────────────────────────────
  for (const s of bundle.payrollSchemes) {
    const paye = checkPayeReference(s.payeRef)
    const ao = s.accountsOfficeRef ? checkAccountsOfficeReference(s.accountsOfficeRef) : null
    const references: IntentReference[] = [{ column: 'paye_reference', entity: 'payroll_scheme', what: `The PAYE reference of scheme ${paye.value}`, result: paye }]
    if (ao) references.push({ column: 'accounts_office_ref', entity: 'payroll_scheme', what: `The Accounts Office reference of PAYE scheme ${paye.value}`, result: ao })
    add({
      table: 'payroll_schemes',
      key: s.key,
      source: s.source,
      match: ['client_id', 'paye_reference'],
      values: {
        client_id: client(s.clientKey),
        paye_reference: paye.value,
        accounts_office_ref: ao?.value ?? null,
        frequency: s.frequency,
        status: s.status,
        payroll_contact_id: s.payrollContactKey ? parent('client_contacts', s.payrollContactKey) : null,
        cis_contractor: s.years.some((y) => (y.cisSubcontractors ?? 0) > 0) ? 1 : 0,
        notes: [s.notes, s.frequencyText ? `Pay frequency in the workbook: ${s.frequencyText}` : null].filter(Boolean).join(' · ') || null
      },
      references
    })
    for (const y of s.years) {
      add({
        table: 'payroll_scheme_years',
        key: `${s.key}:${y.taxYear}`,
        source: s.source,
        match: ['scheme_id', 'tax_year'],
        values: { scheme_id: parent('payroll_schemes', s.key), tax_year: y.taxYear, employees: y.employees, cis_subcontractors: y.cisSubcontractors, rti_status: y.rtiStatus, payroll_file: y.payrollFile }
      })
    }
  }
  for (const p of bundle.pensionSchemes) {
    const letter = p.letterCode ? checkLetterCode(p.letterCode) : null
    add({
      table: 'pension_schemes',
      key: p.key,
      source: p.source,
      match: p.letterCode ? ['letter_code'] : ['client_id', 'letter_code', 'duties_start_date'],
      values: { client_id: client(p.clientKey), provider: p.provider, letter_code: letter?.value ?? null, duties_start_date: p.dutiesStart, declaration_date: p.declarationDate, declaration_status: p.declarationStatus, last_payment_date: p.lastPaymentDate, notes: p.notes },
      references: letter ? [{ column: 'letter_code', entity: 'pension_scheme', what: 'The Pensions Regulator letter code', result: letter }] : []
    })
  }

  // ── Self Assessment ─────────────────────────────────────────────────────
  for (const r of bundle.saRegistrations) {
    const utr = r.utr ? checkUtr(r.utr) : null
    add({
      table: 'sa_registrations',
      key: r.key,
      source: r.source,
      match: ['client_id'],
      values: {
        client_id: client(r.clientKey),
        utr: utr?.value ?? null,
        status: r.status,
        business_description: r.businessDescription,
        filing_routes: JSON.stringify(r.filingRoutes),
        first_year_on_file: r.firstYearOnFile,
        last_year_on_file: r.lastYearOnFile && r.firstYearOnFile && r.lastYearOnFile < r.firstYearOnFile ? r.firstYearOnFile : r.lastYearOnFile,
        notes: r.notes
      },
      references: utr ? [{ column: 'utr', entity: 'sa_registration', what: 'The UTR of the Self Assessment registration', result: utr }] : []
    })
    for (const inc of r.incomeSources) {
      add({ table: 'client_income_sources', key: `${r.clientKey}:income:${inc.kind}:${inc.detail}`, source: r.source, match: ['client_id', 'kind', 'detail'], values: { client_id: client(r.clientKey), kind: inc.kind, detail: inc.detail, active: 1 } })
    }
  }

  // ── Data issues: the workbook's own log plus everything found while reading ──
  for (const i of [...bundle.issues, ...bundle.findings, ...findings]) {
    add({
      table: 'data_issues',
      key: i.key,
      source: i.source,
      match: ['dedupe_key'],
      values: {
        dedupe_key: `import:${i.key}`,
        source: 'import',
        kind: i.kind,
        severity: i.severity,
        status: i.status,
        title: i.title.slice(0, 300),
        detail: [i.detail, `From ${bundle.file.name}, sheet ${i.source.sheet}, row ${i.source.row} (${i.source.id}).`].filter(Boolean).join(' '),
        client_id: i.clientKey ? client(i.clientKey) : null,
        entity: i.entity,
        entity_id: i.source.id,
        field: i.field,
        resolved_at: i.resolvedAt ? `${i.resolvedAt}T00:00:00.000Z` : null,
        waived_reason: i.waivedReason,
        params_json: issueParams(i.choice)
      }
    })
  }

  // ── Held rows: unattributed email addresses and orphan logins (07 §7.2) ──
  // insert_only: a re-import never changes a held row, so a person's discard or
  // attribution stands and a workbook change can't revive a discarded value.
  const expiresOn = addDays(opts.today, HELD_RETENTION_DAYS)
  const held = [...bundle.heldEmails.map((h) => ({ kind: 'email' as const, h, matchWords: h.matchWords })), ...bundle.heldLogins.map((h) => ({ kind: 'login' as const, h, matchWords: null }))]
  for (const { kind, h, matchWords } of held) {
    add({
      table: 'import_held_rows',
      key: h.key,
      source: h.source,
      match: ['source_system', 'external_key'],
      policy: 'insert_only',
      values: {
        source_system: bundle.sourceSystem,
        external_key: h.key,
        kind,
        source_sheet: h.source.sheet,
        source_row: h.source.row,
        source_id: h.source.id,
        client_ref: h.clientRef,
        match_words: matchWords,
        payload_enc: sealed(HELD_PAYLOAD_CONTEXT, JSON.stringify(h.payload)),
        status: 'held',
        expires_on: expiresOn
      }
    })
  }

  // ── Left out on purpose (07 §5, OD-22) ──────────────────────────────────
  // A left-out client's own row goes, with every row that names the client
  // and every row whose parent went (a PAYE scheme's years, which name only
  // the scheme). The rows kept are the very ones the whole workbook gives, so
  // importing again without the omission adds what was left out and changes
  // nothing else.
  const dropped = new Set<RowIntent>()
  const droppedKeys = new Set<string>()
  const droppedPerTable = new Map<EntityTable, number>()
  if (omitted.size) {
    for (const table of TABLE_ORDER) {
      for (const i of intents) {
        if (i.table !== table) continue
        const own = table === 'clients' && omitted.has(i.key)
        if (!own && !Object.values(i.values).some((v) => (isClientToken(v) ? omitted.has(v.$client) : isParentToken(v) && droppedKeys.has(`${v.$parent.table}:${v.$parent.key}`)))) continue
        dropped.add(i)
        droppedKeys.add(`${table}:${i.key}`)
        droppedPerTable.set(table, (droppedPerTable.get(table) ?? 0) + 1)
      }
    }
  }

  return {
    intents: dropped.size ? intents.filter((i) => !dropped.has(i)) : intents,
    findings: findings.filter((f) => !isLeftOut(f.clientKey)),
    dueDates: [...stats.values()].sort((a, b) => a.kind.localeCompare(b.kind)),
    periods: resolved.filter((p) => !isLeftOut(p.clientKey)),
    excluded,
    people: { matched: [...peopleMatched].sort(), unknown: [...peopleUnknown].sort() },
    // Counted table by table in TABLE_ORDER, so the map is already in dependency order.
    leftOut: { cascade: [...droppedPerTable].map(([table, count]) => ({ table, label: tableSpec(table)?.label ?? table, count })) }
  }
}
