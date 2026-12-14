/**
 * Reading what deadlines and onboarding gaps are worked out from: the
 * client's record, its running services, contacts and registers. Read in a
 * handful of queries for any number of clients at once, so a recheck of the
 * whole practice stays quick. Owned by the compliance domain.
 *
 * What only another domain knows (Companies House's dates, HMRC's
 * obligations as `hmrc`, one feed per service) reaches the deadline rules
 * through a fact source the other domain registers
 * (registerDeadlineFactSource), every source read once in one batch with the
 * rest for all the clients worked out (no query per client), so compliance
 * never reads that domain's tables itself (07 §24 item 7, §27.1; the
 * precedent is registerOnboardingEvidence). A client whose facts carry an
 * HMRC feed is a connected client: its plan passes through the breaker.
 *
 * The last made-up-to date the rules take (`csMadeUpTo`) is the later of
 * Companies House's, as a source supplies it, and the period end of the
 * client's latest confirmation statement marked filed, the date it was made
 * up to (confirmationMadeUpTo(), C15.5c), so a statement filed early moves
 * the next one at once, not when Companies House's data catches up.
 *
 * The accounts on file (`accountsOnFile`) are the period ends of the
 * client's accounts rows that have ended (before the day) and are filed,
 * from any origin, or were made by the rules and not retired: the anchors a
 * period of account ends on (periodsOfAccount(), 07 §36.7, C15.6), so a
 * year-end edit never moves or removes a period that has really ended.
 *
 * The client's VAT number and whether a VAT return is on file
 * (`vatNumber`, `hasVatHistory`) are given only when present: evidence the
 * rules weigh against the running services, so VAT work with no VAT service
 * is named, not silent (07 §24 item 4, DC-3).
 *
 * The recorded accounting periods (`accountingPeriods`, the
 * accounting_periods table, compliance migrations 0505 and 0506) are read
 * for every client loaded in one query, as the generator keeps them: the
 * periods of account and the Corporation Tax periods a person, Companies
 * House or a stop fixed, each with its change, reference date, AA01 notice,
 * exception, evidence and the day HMRC's notice to file was served
 * (`ctNoticeServedOn`, FA 1998 Sch 18 para 14(1)(d), P7.46b), so its CT600s
 * are never due before 3 months after it (07 §36.7, C15.27). They are the
 * client's own record: no fact source supplies them.
 */
import type { ClientType, FilingRoute, PayrollStatus, SaStatus, VatStagger } from '@shared/contracts/clients'
import type { AccountingPeriodChange, AccountingPeriodLimitException, AccountingPeriodOrigin, AccountingPeriodScope } from '@shared/contracts/compliance'
import type { RecordedPeriod } from '@shared/domain/accounting-periods'
import type { ClientStatus } from '@shared/domain/client-status'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { RETIRED_RULE_PREFIX } from '@shared/domain/deadline-plan'
import { DEADLINE_RULES_VERSION, confirmationMadeUpTo, type DeadlineFacts, type HmrcDeadlineFacts } from '@shared/domain/deadlines'
import type { Db } from '../../db/connection'
import { getSetting, setSetting } from '../../db/settings'

export interface ClientFactsRow {
  id: number
  code: string
  name: string
  trading_name: string | null
  type: ClientType
  status: ClientStatus
  company_status: string | null
  company_number: string | null
  incorporation_date: string | null
  year_end_month: number | null
  year_end_day: number | null
  utr: string | null
  ct_utr: string | null
  nino_enc: string | null
  vat_number: string | null
  vat_stagger: VatStagger | null
  vat_registered_on: string | null
  paye_ref: string | null
  ch_auth_code_enc: string | null
  charity_number: string | null
  email: string | null
  phone: string | null
  engagement_letter_on: string | null
  assigned_to: number | null
  assignee_name: string | null
  /** The stop dates (07 §36.5): the rules take them as `stopsOn` and `tradingStoppedOn`. */
  ceased_on: string | null
  trading_ceased_on: string | null
}

export const CLIENT_FACT_COLUMNS = `c.id, c.code, c.name, c.trading_name, c.type, c.status, c.company_status, c.company_number, c.incorporation_date,
  c.year_end_month, c.year_end_day, c.utr, c.ct_utr, c.nino_enc, c.vat_number, c.vat_stagger, c.vat_registered_on, c.paye_ref, c.ch_auth_code_enc,
  c.charity_number, c.email, c.phone, c.engagement_letter_on, c.assigned_to, a.name AS assignee_name,
  c.ceased_on, c.trading_ceased_on`

export const CLIENT_FACT_FROM = 'FROM clients c LEFT JOIN users a ON a.id = c.assigned_to'

export interface ServiceFact {
  service: string
  startsOn: CivilDate | null
  endsOn: CivilDate | null
}

export interface ContactFacts {
  total: number
  withName: number
  withEmail: number
  withPhone: number
  directors: number
  members: number
  partners: number
  trustees: number
}

/** Everything about one client that deadlines and gaps are worked out from. */
export interface ClientFacts {
  client: ClientFactsRow
  services: ServiceFact[]
  /** No service is recorded at all (running or not): the type's usual work is assumed for the gaps. */
  servicesUnknown: boolean
  contacts: ContactFacts
  /** Partners, members, trustees on the client's own register, not resigned. */
  memberKinds: Record<string, number>
  payrollSchemes: DeadlineFacts['payrollSchemes']
  pensions: DeadlineFacts['pensions']
  sa: { utr: string | null; status: SaStatus; filingRoutes: FilingRoute[] } | null
  /** What the registered fact sources supply for it, merged (see registerDeadlineFactSource); empty when none do. */
  supplied: SuppliedDeadlineFacts
  /**
   * The last made-up-to date the rules take, in confirmationMadeUpTo()'s
   * order: the later of what the sources supply (Companies House's, while
   * fresh) and the latest confirmation statement marked filed, on or before
   * the day; null for neither.
   */
  csMadeUpTo: CivilDate | null
  /** The period ends of its ended accounts rows that are filed, or generated and not retired, earliest first: the periods' anchors. */
  accountsOnFile: CivilDate[]
  /** A VAT return is on file, open or filed, whoever made it (one marked not needed is not history). */
  hasVatHistory: boolean
  /**
   * Its recorded accounting periods (accounting_periods), periods of account
   * (scope `accounts`) first, then Corporation Tax periods (`ct`), each scope
   * by its end: every value the generator and checkAccountingPeriod() read,
   * the day HMRC's notice to file was served among them. Empty for none.
   */
  accountingPeriods: RecordedPeriod[]
}

// ── Facts from other domains ────────────────────────────────────────────────

/** The facts the client's own records give (deadlineFacts below), which no source may replace. */
const RECORD_FACTS = ['type', 'yearEnd', 'incorporationDate', 'companyNumber', 'vatStagger', 'services', 'payrollSchemes', 'pensions', 'sa', 'vatNumber', 'hasVatHistory', 'accountsOnFile', 'accountingPeriods', 'stopsOn', 'tradingStoppedOn'] as const satisfies ReadonlyArray<
  keyof DeadlineFacts
>

const IS_RECORD_FACT: ReadonlySet<string> = new Set(RECORD_FACTS)

/**
 * What a fact source may tell the rules about a client: any of the facts
 * the client's own records don't give (`csMadeUpTo`, `chAccountsNextDue`,
 * and whatever the rules take next), each left out when it isn't known.
 */
export type SuppliedDeadlineFacts = Partial<Omit<DeadlineFacts, (typeof RECORD_FACTS)[number]>>

export interface DeadlineFactSource {
  /** Unique: '<domain>.<what>'. Registering the same id again replaces it, in its place. */
  id: string
  /**
   * Of these clients, what it knows about each, by client id (read them all
   * in one go; a client it knows nothing about is left out). `today` is the
   * London day the facts are for, for anything that holds only while fresh.
   */
  supply: (db: Db, clientIds: readonly number[], today: CivilDate) => ReadonlyMap<number, SuppliedDeadlineFacts>
  /**
   * The version of how the source reads what it supplies (HMRC's parser,
   * PARSER_VERSION). When it differs from the one the last six-hourly check
   * ran under, the next check runs with trigger `parser_upgrade` (07 §27.1).
   */
  version?: string
}

const sources = new Map<string, DeadlineFactSource>()

/**
 * Lets another domain supply a fact the deadline rules use: integrations,
 * Companies House's last made-up-to date and accounts next due date
 * (07 §24 items 7 and 8), and HMRC's obligations as `hmrc`, by service (§27.1).
 */
export function registerDeadlineFactSource(source: DeadlineFactSource): void {
  sources.set(source.id, source)
}

/** What the last six-hourly check ran under: the deadline rules' version and each versioned source's. */
interface RulesInputs {
  rules: string
  sources: Record<string, string>
}

const INPUTS_GROUP = 'compliance'
const INPUTS_KEY = 'checkedUnder'

function currentInputs(): RulesInputs {
  const out: Record<string, string> = {}
  for (const s of sources.values()) if (typeof s.version === 'string') out[s.id] = s.version
  return { rules: DEADLINE_RULES_VERSION, sources: out }
}

/**
 * What the six-hourly check runs as (07 §27.1, §27.2): `rules_bump` when the
 * deadline rules' version differs from the one the last check ran under,
 * `parser_upgrade` when a source's version does, otherwise null (an ordinary
 * check). The versions now are written as the ones checked under, so call it
 * inside the check's transaction: a check that fails writes nothing. The
 * first check ever is an ordinary one.
 */
export function checkTriggerFor(db: Db): 'rules_bump' | 'parser_upgrade' | null {
  const now = currentInputs()
  const v = getSetting<unknown>(db, INPUTS_GROUP, INPUTS_KEY)
  const stored = v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<RulesInputs>) : null
  if (stored === null || JSON.stringify(stored) !== JSON.stringify(now)) setSetting(db, INPUTS_GROUP, INPUTS_KEY, now)
  if (stored === null) return null
  if (typeof stored.rules === 'string' && stored.rules !== now.rules) return 'rules_bump'
  const before = stored.sources !== null && typeof stored.sources === 'object' ? stored.sources : {}
  for (const [id, version] of Object.entries(now.sources)) {
    const was = before[id]
    if (typeof was === 'string' && was !== version) return 'parser_upgrade'
  }
  return null
}

/** Forgets every fact source (tests). */
export function clearDeadlineFactSources(): void {
  sources.clear()
}

/**
 * HMRC's feeds, by service (07 §27.1): each service's feed goes to the first
 * source that supplies one for it (a null feed supplies nothing), so VAT and,
 * later, Income Tax may come from separate sources and still reach the rules
 * together.
 */
function mergeHmrc(before: HmrcDeadlineFacts | undefined, theirs: HmrcDeadlineFacts): HmrcDeadlineFacts {
  const out: Record<string, unknown> = { ...(before ?? {}) }
  for (const [service, feed] of Object.entries(theirs)) {
    if (feed === undefined || feed === null || out[service]) continue
    out[service] = feed
  }
  return out as HmrcDeadlineFacts
}

/**
 * What every registered source supplies for these clients, by client id,
 * each source read once for all of them. Sources are read in the order
 * they were registered, and a fact goes to the first that supplies a value
 * for it (null or missing supplies nothing), HMRC's feeds service by
 * service (mergeHmrc); a fact the client's own records give is never taken
 * from a source.
 */
function suppliedFacts(db: Db, clientIds: readonly number[], now: Date): Map<number, SuppliedDeadlineFacts> {
  const out = new Map<number, SuppliedDeadlineFacts>()
  if (sources.size === 0) return out
  const today = todayInLondon(now)
  const wanted = new Set(clientIds)
  for (const source of sources.values()) {
    for (const [clientId, facts] of source.supply(db, clientIds, today)) {
      if (!wanted.has(clientId)) continue
      const merged: Record<string, unknown> = out.get(clientId) ?? {}
      for (const [key, value] of Object.entries(facts)) {
        if (IS_RECORD_FACT.has(key) || value === undefined || value === null) continue
        if (key === 'hmrc') {
          merged.hmrc = mergeHmrc(merged.hmrc as HmrcDeadlineFacts | undefined, value as HmrcDeadlineFacts)
          continue
        }
        if (key in merged) continue
        merged[key] = value
      }
      out.set(clientId, merged as SuppliedDeadlineFacts)
    }
  }
  return out
}

const NO_CONTACTS: ContactFacts = { total: 0, withName: 0, withEmail: 0, withPhone: 0, directors: 0, members: 0, partners: 0, trustees: 0 }

/** Runs `sql` with the ids bound as a JSON list (no limit on how many). */
function forIds<T>(db: Db, sql: string, ids: readonly number[]): T[] {
  return db.prepare(sql).all(JSON.stringify(ids)) as T[]
}

const IDS = 'SELECT value FROM json_each(?)'

function group<T extends { client_id: number }>(rows: T[]): Map<number, T[]> {
  const out = new Map<number, T[]>()
  for (const r of rows) {
    const list = out.get(r.client_id)
    if (list) list.push(r)
    else out.set(r.client_id, [r])
  }
  return out
}

/**
 * The facts for each of these clients (rows already read), by client id,
 * with what the registered fact sources supply for them on `now`'s London
 * day.
 */
export function loadFacts(db: Db, clients: readonly ClientFactsRow[], now: Date = new Date()): Map<number, ClientFacts> {
  const ids = clients.map((c) => c.id)
  const out = new Map<number, ClientFacts>()
  if (ids.length === 0) return out

  const services = group(
    forIds<{ client_id: number; service: string; starts_on: string | null; ends_on: string | null; active: number }>(
      db,
      `SELECT client_id, service, starts_on, ends_on, active FROM client_services WHERE client_id IN (${IDS})`,
      ids
    )
  )
  const contacts = new Map(
    forIds<{ client_id: number } & ContactFacts>(
      db,
      `SELECT client_id, count(*) AS total,
         sum(length(trim(name)) > 0) AS withName,
         sum(coalesce(trim(email), '') <> '') AS withEmail,
         sum(coalesce(trim(phone), '') <> '' OR coalesce(trim(mobile), '') <> '') AS withPhone,
         sum(role = 'director') AS directors,
         sum(role = 'member') AS members,
         sum(role = 'partner') AS partners,
         sum(role = 'trustee') AS trustees
       FROM client_contacts WHERE client_id IN (${IDS}) GROUP BY client_id`,
      ids
    ).map((r) => [r.client_id, r])
  )
  const members = group(
    forIds<{ client_id: number; kind: string; n: number }>(
      db,
      `SELECT client_id, kind, count(*) AS n FROM client_members WHERE resigned_on IS NULL AND client_id IN (${IDS}) GROUP BY client_id, kind`,
      ids
    )
  )
  const schemes = group(
    forIds<{ client_id: number; id: number; paye_reference: string; status: PayrollStatus; cis_contractor: number }>(
      db,
      `SELECT client_id, id, paye_reference, status, cis_contractor FROM payroll_schemes WHERE client_id IN (${IDS}) ORDER BY id`,
      ids
    )
  )
  const pensions = group(
    forIds<{ client_id: number; id: number; provider: string | null; letter_code: string | null; duties_start_date: string | null; declaration_date: string | null }>(
      db,
      `SELECT client_id, id, provider, letter_code, duties_start_date, declaration_date FROM pension_schemes WHERE client_id IN (${IDS}) ORDER BY id`,
      ids
    )
  )
  const sa = new Map(
    forIds<{ client_id: number; utr: string | null; status: SaStatus; filing_routes: string }>(db, `SELECT client_id, utr, status, filing_routes FROM sa_registrations WHERE client_id IN (${IDS})`, ids).map((r) => [
      r.client_id,
      r
    ])
  )
  const supplied = suppliedFacts(db, ids, now)
  const today = todayInLondon(now)
  // Each client's latest confirmation statement marked filed: its period end is the date it was made up to (C15.5c).
  const filedStatements = new Map(
    (
      db
        .prepare(
          `SELECT client_id, max(period_end) AS made_up_to FROM deadlines
           WHERE kind = 'confirmation_statement' AND status = 'filed' AND period_end <= ? AND client_id IN (${IDS}) GROUP BY client_id`
        )
        .all(today, JSON.stringify(ids)) as Array<{ client_id: number; made_up_to: string }>
    ).map((r) => [r.client_id, r.made_up_to])
  )
  // Each client's accounts on file: ended, and filed, or generated and not retired (07 §36.7, C15.6).
  const accountsOnFile = group(
    db
      .prepare(
        `SELECT DISTINCT client_id, period_end FROM deadlines
         WHERE kind = 'accounts' AND period_end < ? AND client_id IN (${IDS})
           AND (status = 'filed' OR (origin = 'generated' AND NOT (status = 'not_needed' AND substr(rule, 1, ${RETIRED_RULE_PREFIX.length}) = '${RETIRED_RULE_PREFIX}')))
         ORDER BY client_id, period_end`
      )
      .all(today, JSON.stringify(ids)) as Array<{ client_id: number; period_end: string }>
  )
  // Each client with a VAT return on file, open or filed, from any origin: evidence of VAT work (07 §24 item 4).
  const vatHistory = new Set(
    forIds<{ client_id: number }>(db, `SELECT DISTINCT client_id FROM deadlines WHERE kind = 'vat_return' AND status <> 'not_needed' AND client_id IN (${IDS})`, ids).map((r) => r.client_id)
  )
  // Each client's recorded accounting periods, with the day HMRC's notice to file was served (07 §36.7, C15.27; P7.46b).
  const periods = group(
    forIds<{
      client_id: number
      id: number
      scope: AccountingPeriodScope
      starts_on: string
      ends_on: string
      change: AccountingPeriodChange
      origin: AccountingPeriodOrigin
      reference_date: string | null
      notice_on: string | null
      ct_notice_served_on: string | null
      limit_exception: AccountingPeriodLimitException | null
      evidence: string | null
    }>(
      db,
      `SELECT client_id, id, scope, starts_on, ends_on, change, origin, reference_date, notice_on, ct_notice_served_on, limit_exception, evidence
       FROM accounting_periods WHERE client_id IN (${IDS}) ORDER BY client_id, scope, ends_on, starts_on`,
      ids
    )
  )

  for (const client of clients) {
    const all = services.get(client.id) ?? []
    const saRow = sa.get(client.id)
    let routes: FilingRoute[] = []
    if (saRow) {
      try {
        const parsed = JSON.parse(saRow.filing_routes) as unknown
        routes = Array.isArray(parsed) ? (parsed.filter((x) => typeof x === 'string') as FilingRoute[]) : []
      } catch {
        routes = []
      }
    }
    const theirs = supplied.get(client.id) ?? {}
    out.set(client.id, {
      client,
      services: all.filter((s) => s.active === 1).map((s) => ({ service: s.service, startsOn: s.starts_on, endsOn: s.ends_on })),
      servicesUnknown: all.length === 0,
      contacts: contacts.get(client.id) ?? NO_CONTACTS,
      memberKinds: Object.fromEntries((members.get(client.id) ?? []).map((m) => [m.kind, m.n])),
      payrollSchemes: (schemes.get(client.id) ?? []).map((s) => ({ id: s.id, payeReference: s.paye_reference, status: s.status, cisContractor: s.cis_contractor === 1 })),
      pensions: (pensions.get(client.id) ?? []).map((p) => ({ id: p.id, provider: p.provider, letterCode: p.letter_code, dutiesStartDate: p.duties_start_date, declarationDate: p.declaration_date })),
      sa: saRow ? { utr: saRow.utr, status: saRow.status, filingRoutes: routes } : null,
      supplied: theirs,
      // A source supplies Companies House's date only while it is fresh (integrations/companies-house/facts.ts), so it is taken as read on the day.
      csMadeUpTo: confirmationMadeUpTo(
        { companiesHouse: theirs.csMadeUpTo ? { madeUpTo: theirs.csMadeUpTo, checkedOn: today } : null, filed: filedStatements.get(client.id) ?? null },
        today
      ),
      accountsOnFile: (accountsOnFile.get(client.id) ?? []).map((r) => r.period_end),
      hasVatHistory: vatHistory.has(client.id),
      accountingPeriods: (periods.get(client.id) ?? []).map((r) => ({
        id: r.id,
        scope: r.scope,
        startsOn: r.starts_on,
        endsOn: r.ends_on,
        change: r.change,
        origin: r.origin,
        referenceDate: r.reference_date,
        noticeOn: r.notice_on,
        ctNoticeServedOn: r.ct_notice_served_on,
        limitException: r.limit_exception,
        evidence: r.evidence
      }))
    })
  }
  return out
}

/** One client's row, or null when it no longer exists. */
export function clientFactsRow(db: Db, clientId: number): ClientFactsRow | null {
  return (db.prepare(`SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE c.id = ?`).get(clientId) as ClientFactsRow | undefined) ?? null
}

/**
 * What deadlines are worked out from (the shared rules' shape): the
 * client's own records, then what the fact sources supply, with the last
 * made-up-to date in confirmationMadeUpTo()'s order (left out for none),
 * the VAT number, the VAT history, the accounts on file, the recorded
 * accounting periods (`accountingPeriods`, 07 §36.7) and the stop dates
 * (`stopsOn`, `tradingStoppedOn`, 07 §36.5; each left out for none).
 */
export function deadlineFacts(f: ClientFacts): DeadlineFacts {
  const c = f.client
  const { csMadeUpTo: _supplied, ...supplied } = f.supplied
  const vatNumber = c.vat_number?.trim() ? c.vat_number : null
  return {
    ...supplied,
    ...(f.csMadeUpTo ? { csMadeUpTo: f.csMadeUpTo } : {}),
    ...(vatNumber ? { vatNumber } : {}),
    ...(f.hasVatHistory ? { hasVatHistory: true } : {}),
    ...(f.accountsOnFile.length ? { accountsOnFile: f.accountsOnFile } : {}),
    ...(f.accountingPeriods.length ? { accountingPeriods: f.accountingPeriods } : {}),
    ...(c.ceased_on ? { stopsOn: c.ceased_on } : {}),
    ...(c.trading_ceased_on ? { tradingStoppedOn: c.trading_ceased_on } : {}),
    type: c.type,
    yearEnd: c.year_end_month !== null && c.year_end_day !== null ? { month: c.year_end_month, day: c.year_end_day } : null,
    incorporationDate: c.incorporation_date,
    companyNumber: c.company_number,
    vatStagger: c.vat_stagger,
    services: f.services,
    payrollSchemes: f.payrollSchemes,
    pensions: f.pensions,
    sa: f.sa ? { status: f.sa.status, filingRoutes: f.sa.filingRoutes } : null
  }
}
