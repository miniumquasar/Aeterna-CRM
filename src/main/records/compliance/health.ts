/**
 * The deadline health check: read-only counts that say whether the
 * deadlines the practice sees are complete and right and, where they
 * aren't, which known cause is behind it (07 §23.2, DC-1 to DC-16).
 * Taken before and after a re-import and every sync (07 §29.2, §29.3).
 * Owned by the compliance domain.
 *
 *   deadlineHealth(db, now, { checkRunningSince })
 *       Runs the checks below over the live clients (liveClientsSql: the
 *       clients the practice acts for now, as 07 §23.4 defines them) on
 *       `now`'s London day, and returns counts only: each check's count,
 *       and how it breaks down where it does (by kind, by where the
 *       deadlines came from, by when they are due), with coverage's counts
 *       (deadlineCoverage(), below). H1 also gives the workbook's own VAT
 *       periods texts, and coverage the plan problems' reasons. Never a
 *       name, a code or an id.
 *       It writes nothing: every statement it prepares is checked to be
 *       read-only before it runs. The channel deadlines.health returns it
 *       to managers and partners (src/main/ipc/compliance.ts); its types
 *       are the compliance contract's.
 *
 * The checks, in the order returned (ids are stable; later checks are
 * added to the end of their section):
 *
 *   H1   DC-1          no VAT periods, and the import's note keeps the workbook's text it couldn't read
 *   H2   DC-3          a VAT number, VAT periods or imported VAT returns, and no VAT service at all
 *   H2b  DC-3          the same evidence with the VAT service recorded as not running (deregistered:
 *                      to check by hand, never to switch on)
 *   H3   DC-4          no VAT periods, though two or more of the client's VAT period ends settle them
 *   H4   DC-2, DC-14   a quarterly stagger that contradicts the months of an imported VAT return
 *   H5   DC-6, DC-7    open deadlines by kind, origin and due bucket (overdue, next 30 days, next 90, later)
 *   H6   DC-5          a gap between a kind's last imported period and its first worked-out one
 *   H7   DC-10         imported P11D, partnership, trust, CIS or MTD rows whose service isn't running
 *   H8   DC-12         two open rows for one obligation (one keyed to a register, one not; or near misses)
 *   year_end_missing      DC-13  no year end, though a running accounts, Corporation Tax or annual VAT
 *                                service needs one
 *   cs_off_cycle          DC-9   an open confirmation statement made up to a date the Companies House
 *                                cycle doesn't give (after the last made-up-to date Companies House
 *                                holds, and not a review period's end counted from it); only companies
 *                                whose Companies House data is fresh (registerDeadlineFactSource)
 *   sa_no_route           DC-15  people registered for Self Assessment with no running Self Assessment
 *                                service and no own-agent filing route, so no return is worked out
 *   paye_gives_nothing    DC-16  PAYE schemes of unknown status on a client with no running payroll
 *                                service or running scheme, so no payroll year end is worked out
 *   ct_without_service    DC-11  a Corporation Tax UTR or imported Corporation Tax rows, and no
 *                                Corporation Tax service at all
 *   vat_period_month_out  DC-14  imported VAT returns due no later than a month after their period
 *                                end, which no VAT return is: the period end was worked back from a
 *                                due date after the 7th, so it is a month late
 *   H14                   DC-17  periods of account taken as shortened (`period_change_assumed`,
 *                                07 §36.7, §36.9): the year end changed after accounts on file with
 *                                no period recorded, so the period after them runs to the new year
 *                                end. As the rules work them out for live clients with a running
 *                                accounts or Corporation Tax service, over coverage's range; counted
 *                                here until C15.30 offers *Confirm as shortened* and *It was extended*
 *   H16                   DC-8   annual chains (accounts, CT600, CT payment, SA100, SA800, SA900,
 *                                confirmation statement, P11D, payroll year end) whose period under way
 *                                today, as the rules give it (opened on or before today, not yet
 *                                ended), has no row stored on its key in any origin or status (07 §36.2
 *                                (b), §36.9); by kind, the clients counted once
 *   H17                   DC-20  chains (kind and source; not VAT, CIS, MTD or other) whose latest
 *                                closed row (filed or not needed; retired rows not counting) has no
 *                                live open row after it, though the rules give a successor (07 §36.2
 *                                (c), §36.4, §36.9). When the rules give none (the service ended, it
 *                                does not recur) that is the stated reason, and the chain passes. A
 *                                successor held for a partner by HMRC's breaker is counted until it
 *                                is accepted; by kind, the clients counted once
 *   H18                   07 §36.4  filed confirmation statements filed more than 14 days before their
 *                                period end: probably made up early with no made-up-to date recorded
 *                                (CA 2006 s853A), so the next one runs from the wrong date
 *   H12                   07 §36.6  open manual statutory rows (every kind but *other*) whose key the
 *                                rules no longer give: the plan's `manual_off_rules` note; by kind
 *   H13                   07 §36.6  open manual statutory rows whose key the rules give with another due
 *                                date, overrides included: the plan's `override_stale` note; by kind.
 *                                Both read the rows through manualRowNotes()
 *                                (src/shared/domain/deadline-plan.ts), so they count exactly what the
 *                                plan notes; added after H18 (C15.17)
 *   H9                    07 §36.5  open generated rows (rule not `*.hmrc@*`) of current and winding-down
 *                                clients whose period opens after the client's `ceased_on`: must be 0
 *   H9a                   07 §36.8  open HMRC rows flagged `hmrc_after_stop` (an open data issue on the
 *                                row): for review, never fixed by marking them not needed
 *   H9b                   07 §36.5  open imported or manual rows whose period opens after `ceased_on`, kept
 *                                in the stop's preview or added later: for review. H9 to H9b by kind; a
 *                                stored row's opening day is the one the rules give its key, asked as if
 *                                nothing had stopped, else its period start, its tax year's start or its
 *                                period end
 *   H10                   07 §36.5  winding-down clients (Ceased or Dissolved, or dissolved at Companies
 *                                House; not former) with no `ceased_on`: target 0
 *   H11                   07 §36.5  former clients with open rows (not kept as history), which every list
 *                                hides; by kind. H9 to H11 added after H13 (C15.21a)
 *   H15                   07 §36.7  periods of account and accounts due dates that differ from Companies
 *                                House's: the notes crossCheckCompaniesHouse() gives the live clients'
 *                                periods (`ch_period_differs`, `ch_due_differs`), as the Accounting
 *                                periods card lists them (src/main/records/compliance/periods.ts), one
 *                                period each; only while Companies House's data is under 30 days old
 *                                (its fact source supplies it no longer), and nothing applied (OD-27
 *                                (a)). Added after H11 (C15.32e)
 *
 * Last in the deadlines section, whether the six-hourly background
 * deadline check is alive (07 §29.2, C6.18d), which the audit log can't
 * show, since nothing is written when nothing changed. The job
 * (src/main/ipc/compliance.ts) writes the settings value
 * `compliance.deadlineCheck.lastRunAt` each time it finishes;
 * deadlineHealth() returns it (`backgroundCheck`) and, while the job is
 * running (the app open, the database unlocked: `checkRunningSince`),
 * fails when more than 7 hours have passed since it last finished, or
 * since it started running if that is later:
 *
 *   deadline_check_late   07 §29.2  the whole hours since then, when more than 7; 0 otherwise
 *
 * Then HMRC's data readiness (07 §29.3, P8.64b), the section the panel
 * lists as *Before HMRC feeds deadlines* (counted before
 * `hmrc.feedsDeadlines` leaves `off`; each blocking count is fixed, or
 * accepted by the owner in writing):
 *
 *   vat_no_valid_vrn          a running VAT service and no VAT number checkVatNumber passes
 *   vat_number_shared         VAT numbers (as checkVatNumber tidies them) on more than one live client
 *   mtd_no_nino               a running Making Tax Digital for Income Tax service and no NINO
 *   vat_no_registration_date  a running VAT service and no VAT registration date (OD-35 (a), 0414)
 *   mtd_no_postcode           a running Making Tax Digital for Income Tax service and no postcode
 *
 * H1 to H8 are the queries of 07 §23.4, with London's day in place of
 * date('now'). The checks of OD-46 (H9 onward, 07 §36) come with the tasks
 * that make what they count: H14 with C15.6b, H16 to H18 with C15.9b, H12
 * and H13 with C15.17, H9 to H11 with C15.21a, H15 with C15.32e. Every check runs over the
 * live clients except H9 to H11, which are about the clients that are not:
 * H9 to H10 over the current and winding-down ones (deadlineClientsSql,
 * src/main/records/compliance/deadlines.ts), H11 over the former ones.
 *
 *   deadlineCoverage(db, now)
 *       Coverage (07 §29.7, C6.20): for every live client and every kind
 *       of deadline its services and registers give (the kinds the rules
 *       give it from two years back to 42 months ahead, and the kinds a
 *       plan problem stops them working out), its *latest* period, the
 *       most recent stored row ending on or before `now`'s London day, in
 *       any status, and its *next*, the first open stored row ending after
 *       it. Rows kept as history are left out of both, and rows the rules
 *       retired out of the latest. Each is labelled where it came from:
 *       HMRC (an HMRC-confirmed rule, `vat.hmrc@…`), rule, import or
 *       manual. When one is missing, the line carries the reason the plan
 *       problems give for its kind, if any. It names clients, so it stays
 *       in main (Settings → HMRC lists the lines); it writes nothing, like
 *       the checks. deadlineHealth() carries its counts (`coverage`): by
 *       kind, where the latest and next came from or that there is none,
 *       the clients with neither and no stated reason (the pass is 0), and
 *       the reasons given.
 */
import {
  DUE_BUCKETS,
  type CoverageLine,
  type CoverageOrigin,
  type CoverageOriginCounts,
  type CoveragePeriod,
  type DeadlineCoverage,
  type DeadlineCoverageCounts,
  type DeadlineCoverageKind,
  type DeadlineCheckRun,
  type DeadlineHealth,
  type DeadlineHealthCheck,
  type DeadlineHealthCheckId,
  type DeadlineHealthPart,
  type DeadlineHealthSection,
  type DeadlineHealthUnit,
  type DeadlineRow,
  type DeadlineStatus
} from '@shared/contracts/compliance'
import { liveClientsSql } from '@shared/domain/client-status'
import { checkVatNumber } from '@shared/domain/references'
import { addDays, addMonths, addYears, compareDates, parseCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { PERIOD_CHANGE_ASSUMED, crossCheckCompaniesHouse, periodsOfAccount, type CompaniesHouseAccountsFacts, type PeriodInputs } from '@shared/domain/accounting-periods'
import { RETIRED_RULE_PREFIX, WITHIN_YEAR_ONLY, deadlineKey, isRetired, manualRowNotes, type HmrcFlagCode, type ManualRowNoteCode, type StoredDeadline } from '@shared/domain/deadline-plan'
import { DEADLINE_KINDS, deadlineOccurrences, deadlinePlanProblems, nextConfirmationDate, taxYearStart, yearEndInUse, type DeadlineFacts, type DeadlineKind, type PlanProblem } from '@shared/domain/deadlines'
import type { Db } from '../../db/connection'
import { deadlineClientsSql } from './deadlines'
import { CLIENT_FACT_COLUMNS, CLIENT_FACT_FROM, deadlineFacts, loadFacts, type ClientFactsRow } from './facts'

// What it returns is the channel's result (deadlines.health), declared in the compliance contract.
export {
  COVERAGE_ORIGINS,
  COVERAGE_ORIGIN_LABELS,
  DEADLINE_HEALTH_CHECKS,
  DEADLINE_HEALTH_SECTIONS,
  DEADLINE_HEALTH_SECTION_LABELS,
  DUE_BUCKETS,
  type CoverageLine,
  type CoverageOrigin,
  type CoverageOriginCounts,
  type CoveragePeriod,
  type DeadlineCoverage,
  type DeadlineCoverageCounts,
  type DeadlineCoverageKind,
  type DeadlineCheckRun,
  type DeadlineHealth,
  type DeadlineHealthCheck,
  type DeadlineHealthCheckId,
  type DeadlineHealthPart,
  type DeadlineHealthSection,
  type DeadlineHealthUnit,
  type DueBucket
} from '@shared/contracts/compliance'

// ── Reading, and only reading ───────────────────────────────────────────────

/** Runs a query, refusing any statement that would change the database. */
function all<T>(db: Db, sql: string, ...params: unknown[]): T[] {
  const statement = db.prepare(sql)
  if (!statement.readonly) throw new Error('The deadline health check only reads the database.')
  return statement.all(...params) as T[]
}

const one = (db: Db, sql: string, ...params: unknown[]): number => all<{ n: number | null }>(db, sql, ...params)[0]?.n ?? 0

const LIVE = liveClientsSql('c')

const IDS = 'SELECT value FROM json_each(?)'

/** The note the import adds when it can't read the workbook's VAT periods (src/main/import/core/project.ts). */
const VAT_PERIODS_NOTE = 'VAT periods in the workbook: '

/** The notes the import joins are separated so. */
const NOTE_SEPARATOR = ' · '

const runningService = (service: string): string => `EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = '${service}' AND s.active = 1)`

const kindOrder = (kind: DeadlineKind): number => DEADLINE_KINDS.indexOf(kind)

/** Rows of (client, kind) as a check's breakdown by kind, and the clients among them. */
function byKind(rows: ReadonlyArray<{ client_id: number; kind: DeadlineKind }>): { count: number; parts: DeadlineHealthPart[] } {
  const perKind = new Map<DeadlineKind, number>()
  for (const r of rows) perKind.set(r.kind, (perKind.get(r.kind) ?? 0) + 1)
  return {
    count: new Set(rows.map((r) => r.client_id)).size,
    parts: [...perKind].sort(([a], [b]) => kindOrder(a) - kindOrder(b)).map(([kind, count]) => ({ kind, count }))
  }
}

// ── H1 to H8 (07 §23.4) ─────────────────────────────────────────────────────

function h1(db: Db): Pick<DeadlineHealthCheck, 'count' | 'parts'> {
  const rows = all<{ text: string; n: number }>(
    db,
    `SELECT CASE WHEN instr(rest, ?) > 0 THEN substr(rest, 1, instr(rest, ?) - 1) ELSE rest END AS text, count(*) AS n
     FROM (SELECT substr(c.notes, instr(c.notes, ?) + ?) AS rest FROM clients c
           WHERE c.vat_stagger IS NULL AND instr(c.notes, ?) > 0 AND ${LIVE})
     GROUP BY 1 ORDER BY 2 DESC, 1`,
    NOTE_SEPARATOR,
    NOTE_SEPARATOR,
    VAT_PERIODS_NOTE,
    VAT_PERIODS_NOTE.length,
    VAT_PERIODS_NOTE
  )
  return { count: rows.reduce((n, r) => n + r.n, 0), parts: rows.map((r) => ({ text: r.text, count: r.n })) }
}

const VAT_EVIDENCE = `(c.vat_number IS NOT NULL OR c.vat_stagger IS NOT NULL
  OR EXISTS (SELECT 1 FROM deadlines d WHERE d.client_id = c.id AND d.kind = 'vat_return' AND d.origin = 'imported'))`

const h2 = (db: Db): number =>
  one(db, `SELECT count(*) AS n FROM clients c WHERE ${LIVE} AND ${VAT_EVIDENCE} AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat')`)

const h2b = (db: Db): number =>
  one(
    db,
    `SELECT count(*) AS n FROM clients c WHERE ${LIVE} AND ${VAT_EVIDENCE}
       AND EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat' AND s.active = 0)
       AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'vat' AND s.active = 1)`
  )

const h3 = (db: Db): number =>
  one(
    db,
    `SELECT count(*) AS n FROM (
       SELECT c.id, count(DISTINCT CAST(substr(d.period_end, 6, 2) AS INTEGER) % 3) AS residues, count(*) AS periods
       FROM clients c JOIN deadlines d ON d.client_id = c.id AND d.kind = 'vat_return'
       WHERE ${LIVE} AND c.vat_stagger IS NULL
       GROUP BY c.id) WHERE residues = 1 AND periods >= 2`
  )

const h4 = (db: Db): number =>
  one(
    db,
    `SELECT count(DISTINCT c.id) AS n FROM clients c
     JOIN deadlines d ON d.client_id = c.id AND d.kind = 'vat_return' AND d.origin = 'imported'
     WHERE ${LIVE} AND c.vat_stagger IN ('1', '2', '3') AND (CAST(substr(d.period_end, 6, 2) AS INTEGER) % 3) <> (CAST(c.vat_stagger AS INTEGER) - 1)`
  )

function h5(db: Db, today: CivilDate): Pick<DeadlineHealthCheck, 'count' | 'parts'> {
  const rows = all<{ kind: DeadlineKind; origin: 'generated' | 'manual' | 'imported'; bucket: number; n: number }>(
    db,
    `SELECT d.kind, d.origin,
       CASE WHEN d.due_date < ? THEN 0 WHEN d.due_date <= ? THEN 1 WHEN d.due_date <= ? THEN 2 ELSE 3 END AS bucket, count(*) AS n
     FROM deadlines d JOIN clients c ON c.id = d.client_id
     WHERE d.status = 'open' AND ${LIVE}
     GROUP BY 1, 2, 3`,
    today,
    addDays(today, 30),
    addDays(today, 90)
  )
  rows.sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || a.origin.localeCompare(b.origin) || a.bucket - b.bucket)
  return { count: rows.reduce((n, r) => n + r.n, 0), parts: rows.map((r) => ({ kind: r.kind, origin: r.origin, bucket: DUE_BUCKETS[r.bucket], count: r.n })) }
}

const h6 = (db: Db): Pick<DeadlineHealthCheck, 'count' | 'parts'> =>
  byKind(
    all(
      db,
      `SELECT g.client_id, g.kind FROM (
         SELECT client_id, kind, max(CASE WHEN origin = 'imported' THEN period_end END) AS last_imported,
                min(CASE WHEN origin = 'generated' THEN period_end END) AS first_generated
         FROM deadlines GROUP BY client_id, kind) g
       JOIN clients c ON c.id = g.client_id
       WHERE ${LIVE} AND g.last_imported IS NOT NULL AND g.first_generated IS NOT NULL
         AND julianday(g.first_generated) - julianday(g.last_imported) >
             CASE g.kind WHEN 'vat_return' THEN (CASE c.vat_stagger WHEN 'monthly' THEN 45 WHEN 'annual' THEN 400 ELSE 100 END)
                         WHEN 'cis_return' THEN 45 WHEN 'mtd_update' THEN 100 ELSE 400 END`
    )
  )

const h7 = (db: Db): Pick<DeadlineHealthCheck, 'count' | 'parts'> =>
  byKind(
    all(
      db,
      `SELECT DISTINCT d.client_id, d.kind FROM deadlines d JOIN clients c ON c.id = d.client_id
       WHERE ${LIVE} AND d.origin = 'imported' AND d.kind IN ('p11d', 'partnership_return', 'trust_return', 'cis_return', 'mtd_update')
         AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = d.client_id AND s.active = 1
                         AND s.service = CASE d.kind WHEN 'cis_return' THEN 'cis' WHEN 'mtd_update' THEN 'mtd_income_tax' ELSE d.kind END)`
    )
  )

function h8(db: Db): Pick<DeadlineHealthCheck, 'count' | 'parts'> {
  // Two PAYE schemes or two pensions on one date are separate obligations and are not counted.
  // The 20 days are wider than the ±10-day slot of 07 §27.1 on purpose, to catch near misses.
  const rows = all<{ kind: DeadlineKind; pairs: number }>(
    db,
    `SELECT a.kind, count(*) AS pairs FROM deadlines a
     JOIN deadlines b ON b.client_id = a.client_id AND b.kind = a.kind AND b.id > a.id AND a.status = 'open' AND b.status = 'open'
      AND ((a.period_end = b.period_end AND a.source <> b.source AND '' IN (a.source, b.source))
           OR (a.period_end <> b.period_end AND abs(julianday(a.period_end) - julianday(b.period_end)) < 20))
     JOIN clients c ON c.id = a.client_id
     WHERE ${LIVE}
     GROUP BY a.kind`
  )
  rows.sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind))
  return { count: rows.reduce((n, r) => n + r.pairs, 0), parts: rows.map((r) => ({ kind: r.kind, count: r.pairs })) }
}

// ── The further checks ──────────────────────────────────────────────────────

/** Year end missing (DC-13), with the kinds of deadline it blocks. */
function yearEndMissing(db: Db): Pick<DeadlineHealthCheck, 'count' | 'parts'> {
  const r = all<{ n: number; accounts: number | null; ct600: number | null; vat: number | null }>(
    db,
    `SELECT count(*) AS n, sum(accounts) AS accounts, sum(ct600) AS ct600, sum(vat) AS vat FROM (
       SELECT (c.type IN ('company', 'llp', 'charity') AND ${runningService('accounts')}) AS accounts,
              (c.type IN ('company', 'charity') AND ${runningService('ct600')}) AS ct600,
              (coalesce(c.vat_stagger, '') = 'annual' AND ${runningService('vat')}) AS vat
       FROM clients c WHERE ${LIVE} AND c.year_end_month IS NULL)
     WHERE accounts OR ct600 OR vat`
  )[0]
  const parts: DeadlineHealthPart[] = [
    { kind: 'accounts' as const, count: r?.accounts ?? 0 },
    { kind: 'ct600' as const, count: r?.ct600 ?? 0 },
    { kind: 'vat_return' as const, count: r?.vat ?? 0 }
  ].filter((p) => p.count > 0)
  return { count: r?.n ?? 0, parts }
}

/**
 * Confirmation statements off the Companies House cycle (DC-9): of the
 * companies with an open statement, those for which Companies House's
 * fresh data gives the last made-up-to date (through the fact sources, so
 * compliance never reads integrations' tables), whose open statement is
 * made up to a later date that isn't the end of a review period counted
 * on from it.
 */
function csOffCycle(db: Db, now: Date): number {
  const companies = all<ClientFactsRow>(
    db,
    `SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM}
     WHERE ${LIVE} AND EXISTS (SELECT 1 FROM deadlines d WHERE d.client_id = c.id AND d.kind = 'confirmation_statement' AND d.status = 'open')`
  )
  if (!companies.length) return 0
  const madeUpTo = new Map<number, CivilDate>()
  for (const [clientId, f] of loadFacts(db, companies, now)) {
    const m = f.supplied.csMadeUpTo
    // As the rules take it: a date, and not before incorporation.
    if (m && parseCivilDate(m) && !(f.client.incorporation_date && compareDates(m, f.client.incorporation_date) < 0)) madeUpTo.set(clientId, m)
  }
  if (!madeUpTo.size) return 0
  const open = all<{ client_id: number; period_end: CivilDate }>(
    db,
    `SELECT client_id, period_end FROM deadlines WHERE kind = 'confirmation_statement' AND status = 'open' AND client_id IN (${IDS})`,
    JSON.stringify([...madeUpTo.keys()])
  )
  const off = new Set<number>()
  for (const row of open) {
    const from = madeUpTo.get(row.client_id)!
    if (!parseCivilDate(row.period_end) || compareDates(row.period_end, from) <= 0) continue
    let at = nextConfirmationDate(from)
    while (compareDates(at, row.period_end) < 0) at = nextConfirmationDate(at)
    if (at !== row.period_end) off.add(row.client_id)
  }
  return off.size
}

const saNoRoute = (db: Db): number =>
  one(
    db,
    `SELECT count(*) AS n FROM clients c JOIN sa_registrations r ON r.client_id = c.id
     WHERE ${LIVE} AND c.type IN ('individual', 'sole_trader') AND r.status = 'registered'
       AND NOT ${runningService('self_assessment')}
       AND NOT EXISTS (SELECT 1 FROM json_each(r.filing_routes) j WHERE j.value = 'own_agent')`
  )

const payeGivesNothing = (db: Db): number =>
  one(
    db,
    `SELECT count(*) AS n FROM payroll_schemes ps JOIN clients c ON c.id = ps.client_id
     WHERE ${LIVE} AND ps.status = 'unknown' AND NOT ${runningService('payroll')}
       AND NOT EXISTS (SELECT 1 FROM payroll_schemes o WHERE o.client_id = c.id AND o.status = 'running')`
  )

const ctWithoutService = (db: Db): number =>
  one(
    db,
    `SELECT count(*) AS n FROM clients c
     WHERE ${LIVE}
       AND (coalesce(trim(c.ct_utr), '') <> ''
            OR EXISTS (SELECT 1 FROM deadlines d WHERE d.client_id = c.id AND d.kind IN ('ct600', 'ct_payment') AND d.origin = 'imported'))
       AND NOT EXISTS (SELECT 1 FROM client_services s WHERE s.client_id = c.id AND s.service = 'ct600')`
  )

/**
 * Imported VAT returns a month out (DC-14). Every VAT return is due at
 * least a month and 7 days after its period end; one due no later than a
 * month after it had its period end worked back from a due date after the
 * 7th (a Direct Debit date, a typo), which gives the month after the right
 * one: due 10 Nov gives 31 Oct, not 30 Sep.
 */
function vatPeriodMonthOut(db: Db): number {
  const rows = all<{ period_end: CivilDate; due_date: CivilDate }>(
    db,
    `SELECT d.period_end, d.due_date FROM deadlines d JOIN clients c ON c.id = d.client_id
     WHERE ${LIVE} AND d.kind = 'vat_return' AND d.origin = 'imported'`
  )
  return rows.filter((r) => parseCivilDate(r.period_end) && parseCivilDate(r.due_date) && compareDates(r.due_date, addMonths(r.period_end, 1, { monthEnd: 'keep' })) <= 0).length
}

// ── H14: periods taken as shortened (07 §36.9, C15.6b) ──────────────────────

/**
 * Periods of account carrying `period_change_assumed` (07 §36.7): of the
 * live clients with a running accounts or Corporation Tax service, those
 * the rules give accounts or Corporation Tax deadlines in coverage's range;
 * and of their periods ending in it, as the rules work them out (the year
 * end in use, incorporation and the accounts on file), the ones taken as
 * shortened. A bare year-end edit after accounts on file makes one.
 */
function periodsAssumed(db: Db, now: Date): number {
  const clients = all<ClientFactsRow>(
    db,
    `SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE ${LIVE} AND (${runningService('accounts')} OR ${runningService('ct600')}) ORDER BY c.id`
  )
  if (!clients.length) return 0
  const range = coverageRange(todayInLondon(now))
  let count = 0
  for (const [, f] of loadFacts(db, clients, now)) {
    const facts = deadlineFacts(f)
    const yearEnd = facts.yearEnd ?? yearEndInUse(facts)?.yearEnd
    if (!yearEnd || !deadlineOccurrences(facts, range).some((o) => o.kind === 'accounts' || o.kind === 'ct600')) continue
    const periods = periodsOfAccount({ yearEnd, incorporated: facts.incorporationDate, anchors: facts.accountsOnFile ?? [] }, range)
    count += periods.filter((p) => p.problem === PERIOD_CHANGE_ASSUMED).length
  }
  return count
}

// ── H16 to H18: the year in progress and roll-forward (07 §36.9, C15.9b) ───

/** The annual chains whose period under way is stored as soon as it starts (07 §36.2 (b)). */
const ANNUAL_CHAINS: ReadonlySet<DeadlineKind> = new Set<DeadlineKind>([
  'accounts',
  'ct600',
  'ct_payment',
  'self_assessment',
  'partnership_return',
  'trust_return',
  'confirmation_statement',
  'p11d',
  'payroll_year_end'
])

/** How far after a closed row its successor is looked for, as afterDeadlineClosed() looks (src/main/records/compliance/deadlines.ts). */
const SUCCESSOR_MONTHS = 48

/** The facts of the clients `which` selects, for the ids given (all of them when none are), by client id. */
function factsWhere(db: Db, now: Date, which: string, ids?: readonly number[]): Map<number, DeadlineFacts> {
  const only = ids ? ` AND c.id IN (${IDS})` : ''
  const rows = all<ClientFactsRow>(db, `SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE ${which}${only} ORDER BY c.id`, ...(ids ? [JSON.stringify(ids)] : []))
  if (!rows.length) return new Map()
  return new Map([...loadFacts(db, rows, now)].map(([id, f]) => [id, deadlineFacts(f)]))
}

/** The live clients' facts, for the ids given (every live client when none are), by client id. */
const liveFacts = (db: Db, now: Date, ids?: readonly number[]): Map<number, DeadlineFacts> => factsWhere(db, now, LIVE, ids)

/** The current and winding-down clients' facts, for the ids given, by client id. */
const deadlineClientFacts = (db: Db, now: Date, ids: readonly number[]): Map<number, DeadlineFacts> => factsWhere(db, now, deadlineClientsSql('c'), ids)

/**
 * H16: of the periods the rules give each live client that are under way
 * today (opened on or before it, ending on or after it) in an annual
 * chain, those with no row stored on their key (kind, period end and
 * source), in any origin or status: the rows rule (b) stores.
 */
function periodsUnderWayMissing(db: Db, now: Date): Pick<DeadlineHealthCheck, 'count' | 'parts'> {
  const today = todayInLondon(now)
  const stored = new Set(
    all<{ client_id: number; kind: string; period_end: CivilDate; source: string }>(
      db,
      `SELECT d.client_id, d.kind, d.period_end, d.source FROM deadlines d JOIN clients c ON c.id = d.client_id WHERE ${LIVE}`
    ).map((r) => `${r.client_id}|${deadlineKey({ kind: r.kind, periodEnd: r.period_end, source: r.source })}`)
  )
  const missing = new Map<string, { client_id: number; kind: DeadlineKind }>()
  for (const [clientId, facts] of liveFacts(db, now)) {
    for (const o of deadlineOccurrences(facts, coverageRange(today))) {
      if (!ANNUAL_CHAINS.has(o.kind) || compareDates(o.opensOn, today) > 0 || compareDates(o.periodEnd, today) < 0) continue
      if (!stored.has(`${clientId}|${deadlineKey(o)}`)) missing.set(`${clientId}|${o.kind}`, { client_id: clientId, kind: o.kind })
    }
  }
  return byKind([...missing.values()])
}

/**
 * H17: of the live clients' chains (kind and source) that roll forward
 * after a close (every kind but VAT, CIS, MTD and other), those whose
 * latest closed row has no live open row after it while the rules give a
 * successor. A chain the rules give no successor (the service ended, it
 * does not recur) has its reason and passes.
 */
function successorsMissing(db: Db, now: Date): Pick<DeadlineHealthCheck, 'count' | 'parts'> {
  const rows = all<{ client_id: number; kind: DeadlineKind; source: string; period_end: CivilDate; status: DeadlineStatus; historic: number; origin: DeadlineRow['origin']; rule: string }>(
    db,
    `SELECT d.client_id, d.kind, d.source, d.period_end, d.status, d.historic, d.origin, d.rule
     FROM deadlines d JOIN clients c ON c.id = d.client_id
     WHERE ${LIVE} AND d.kind NOT IN (${IDS})
     ORDER BY d.client_id, d.kind, d.source, d.period_end`,
    JSON.stringify([...WITHIN_YEAR_ONLY, 'other'])
  )
  const chains = new Map<string, { client_id: number; kind: DeadlineKind; source: string; closed: CivilDate | null; liveAfter: boolean }>()
  for (const r of rows) {
    const key = `${r.client_id}|${r.kind}|${r.source}`
    let chain = chains.get(key)
    if (!chain) chains.set(key, (chain = { client_id: r.client_id, kind: r.kind, source: r.source, closed: null, liveAfter: false }))
    // Rows come in period order: each close starts the chain's tail again.
    if (r.status !== 'open' && !isRetired(r)) {
      chain.closed = r.period_end
      chain.liveAfter = false
    } else if (chain.closed && r.status === 'open' && r.historic === 0 && compareDates(r.period_end, chain.closed) > 0) chain.liveAfter = true
  }
  const unfollowed = [...chains.values()].filter((c) => c.closed !== null && !c.liveAfter)
  if (!unfollowed.length) return { count: 0, parts: [] }
  const facts = liveFacts(db, now, [...new Set(unfollowed.map((c) => c.client_id))])
  const missing = new Map<string, { client_id: number; kind: DeadlineKind }>()
  for (const c of unfollowed) {
    const f = facts.get(c.client_id)
    const closed = c.closed!
    if (!f) continue
    const range = { from: addDays(closed, 1), to: addMonths(closed, SUCCESSOR_MONTHS) }
    if (deadlineOccurrences(f, range).some((o) => o.kind === c.kind && o.source === c.source && compareDates(o.periodEnd, closed) > 0)) {
      missing.set(`${c.client_id}|${c.kind}`, { client_id: c.client_id, kind: c.kind })
    }
  }
  return byKind([...missing.values()])
}

/** H18: the live clients' filed confirmation statements filed more than 14 days before their period end (the made-up-to date). */
const csFiledEarly = (db: Db): number =>
  one(
    db,
    `SELECT count(*) AS n FROM deadlines d JOIN clients c ON c.id = d.client_id
     WHERE ${LIVE} AND d.kind = 'confirmation_statement' AND d.status = 'filed' AND d.done_on IS NOT NULL
       AND julianday(d.period_end) - julianday(d.done_on) > 14`
  )

// ── H12 and H13: manual rows the rules disagree with (07 §36.6, §36.9, C15.17) ─

type ManualCounts = Record<ManualRowNoteCode, Pick<DeadlineHealthCheck, 'count' | 'parts'>>

/**
 * The live clients' open manual rows of a statutory kind, read as the plan
 * reads them (manualRowNotes(): the rules asked about each row's own period
 * end): counted by note, each by kind. A row the rules give with the same
 * due date is in neither.
 */
function manualRowsAgainstRules(db: Db, now: Date): ManualCounts {
  const rows = all<{ client_id: number; id: number; kind: DeadlineKind; period_end: CivilDate; period_start: CivilDate | null; tax_year: string | null; source: string; due_date: CivilDate; rule: string }>(
    db,
    `SELECT d.client_id, d.id, d.kind, d.period_end, d.period_start, d.tax_year, d.source, d.due_date, d.rule
     FROM deadlines d JOIN clients c ON c.id = d.client_id
     WHERE ${LIVE} AND d.origin = 'manual' AND d.status = 'open' AND d.kind <> 'other'
     ORDER BY d.client_id, d.id`
  )
  const perKind: Record<ManualRowNoteCode, Map<DeadlineKind, number>> = { manual_off_rules: new Map(), override_stale: new Map() }
  if (rows.length) {
    const byClient = new Map<number, StoredDeadline[]>()
    for (const r of rows) {
      const list = byClient.get(r.client_id) ?? []
      list.push({
        id: r.id,
        kind: r.kind,
        periodEnd: r.period_end,
        periodStart: r.period_start,
        taxYear: r.tax_year,
        source: r.source,
        dueDate: r.due_date,
        basis: '',
        rule: r.rule,
        origin: 'manual',
        status: 'open',
        assigneeId: null,
        note: null,
        linkedBy: []
      })
      byClient.set(r.client_id, list)
    }
    const facts = liveFacts(db, now, [...byClient.keys()])
    for (const [clientId, stored] of byClient) {
      const f = facts.get(clientId)
      if (!f) continue
      for (const note of manualRowNotes(stored, f)) perKind[note.code].set(note.kind, (perKind[note.code].get(note.kind) ?? 0) + 1)
    }
  }
  const counted = (m: Map<DeadlineKind, number>): Pick<DeadlineHealthCheck, 'count' | 'parts'> => ({
    count: [...m.values()].reduce((n, c) => n + c, 0),
    parts: [...m].sort(([a], [b]) => kindOrder(a) - kindOrder(b)).map(([kind, count]) => ({ kind, count }))
  })
  return { manual_off_rules: counted(perKind.manual_off_rules), override_stale: counted(perKind.override_stale) }
}

// ── H9 to H11: stopped, winding-down and former clients (07 §36.5, §36.9, C15.21a) ─

/** Current and winding-down clients: those whose deadlines are worked out and listed (deadlineClientsSql, 07 §36.5). */
const DEADLINE_CLIENT = deadlineClientsSql('c')

/** The data issue the plan raises on an open HMRC row whose period opens after the business stopped (07 §36.8). */
const HMRC_AFTER_STOP: HmrcFlagCode = 'hmrc_after_stop'

type StopCounts = Record<'H9' | 'H9a' | 'H9b', Pick<DeadlineHealthCheck, 'count' | 'parts'>>

/**
 * The open rows of current and winding-down clients with `ceased_on` whose
 * period opens after it, counted three ways: H9 generated rows the rules
 * made (rule not `*.hmrc@*`: these must not exist), H9a HMRC rows flagged
 * `hmrc_after_stop` (an open issue on the row), and H9b imported and manual
 * rows (kept in the stop's preview or added since). A stored row's opening
 * day is never stored: it is the day the rules give its key, asked as if
 * nothing had stopped; failing that its period start, the start of its tax
 * year, or its period end. Each by kind, counting rows.
 */
function rowsAfterStop(db: Db, now: Date): StopCounts {
  const rows = all<{ client_id: number; id: number; kind: DeadlineKind; period_end: CivilDate; period_start: CivilDate | null; tax_year: string | null; source: string; origin: DeadlineRow['origin']; rule: string; ceased_on: CivilDate; flagged: number }>(
    db,
    `SELECT d.client_id, d.id, d.kind, d.period_end, d.period_start, d.tax_year, d.source, d.origin, d.rule, c.ceased_on,
            EXISTS (SELECT 1 FROM data_issues i WHERE i.entity = 'deadline' AND i.entity_id = CAST(d.id AS TEXT) AND i.kind = ?
                    AND i.status IN ('open', 'in_progress')) AS flagged
     FROM deadlines d JOIN clients c ON c.id = d.client_id
     WHERE ${DEADLINE_CLIENT} AND c.ceased_on IS NOT NULL AND d.status = 'open' AND d.period_end > c.ceased_on
     ORDER BY d.client_id, d.id`,
    HMRC_AFTER_STOP
  )
  const perKind: Record<keyof StopCounts, Map<DeadlineKind, number>> = { H9: new Map(), H9a: new Map(), H9b: new Map() }
  if (rows.length) {
    const facts = deadlineClientFacts(db, now, [...new Set(rows.map((r) => r.client_id))])
    const given = new Map<number, Map<string, CivilDate>>()
    const opensOn = (r: (typeof rows)[number]): CivilDate => {
      let keys = given.get(r.client_id)
      if (!keys) {
        const f = facts.get(r.client_id)
        const ends = rows.filter((x) => x.client_id === r.client_id).map((x) => x.period_end)
        const range = { from: ends.reduce((a, b) => (compareDates(a, b) <= 0 ? a : b)), to: ends.reduce((a, b) => (compareDates(a, b) >= 0 ? a : b)) }
        keys = new Map(f ? deadlineOccurrences({ ...f, stopsOn: null }, range).map((o) => [deadlineKey(o), o.opensOn]) : [])
        given.set(r.client_id, keys)
      }
      return keys.get(deadlineKey({ kind: r.kind, periodEnd: r.period_end, source: r.source })) ?? r.period_start ?? (r.tax_year ? taxYearStart(r.tax_year) : null) ?? r.period_end
    }
    for (const r of rows) {
      if (compareDates(opensOn(r), r.ceased_on) <= 0) continue
      const check: keyof StopCounts | null = HMRC_RULE.test(r.rule) ? (r.flagged ? 'H9a' : null) : r.origin === 'generated' ? 'H9' : 'H9b'
      if (check) perKind[check].set(r.kind, (perKind[check].get(r.kind) ?? 0) + 1)
    }
  }
  const counted = (m: Map<DeadlineKind, number>): Pick<DeadlineHealthCheck, 'count' | 'parts'> => ({
    count: [...m.values()].reduce((n, c) => n + c, 0),
    parts: [...m].sort(([a], [b]) => kindOrder(a) - kindOrder(b)).map(([kind, count]) => ({ kind, count }))
  })
  return { H9: counted(perKind.H9), H9a: counted(perKind.H9a), H9b: counted(perKind.H9b) }
}

/** H10: winding-down clients (Ceased or Dissolved, or dissolved at Companies House; not former) with no `ceased_on`: nothing opening after today is made for them until it is recorded. */
const windingDownUndated = (db: Db): number => one(db, `SELECT count(*) AS n FROM clients c WHERE ${DEADLINE_CLIENT} AND NOT ${LIVE} AND c.ceased_on IS NULL`)

/** H11: former clients with open rows, hidden from every list (not kept as history); the clients, by kind. */
const formerClientsHidden = (db: Db): Pick<DeadlineHealthCheck, 'count' | 'parts'> =>
  byKind(all(db, `SELECT d.client_id, d.kind FROM deadlines d JOIN clients c ON c.id = d.client_id WHERE NOT ${DEADLINE_CLIENT} AND d.status = 'open' AND d.historic = 0`))

// ── H15: periods and due dates differing from Companies House (07 §36.7, §36.9, C15.32e) ─

/** A date as a fact source supplied it, or null when it isn't one. */
const suppliedDate = (value: unknown): CivilDate | null => (typeof value === 'string' && parseCivilDate(value) ? value : null)

/**
 * Companies House's accounts dates among a client's facts, read as the
 * Accounting periods card reads them (src/main/records/compliance/periods.ts):
 * the last accounts period, the next made-up-to date and the next due date
 * its fact source supplies (C15.32a), or null when it supplies none. The
 * source supplies them only while its data is under 30 days old, so they
 * are taken as fresh.
 */
function companiesHouseAccounts(f: DeadlineFacts): CompaniesHouseAccountsFacts | null {
  const supplied = f as DeadlineFacts & { chLastAccountsPeriod?: unknown; chAccountsNextMadeUpTo?: unknown }
  const l = supplied.chLastAccountsPeriod
  const last = l !== null && typeof l === 'object' ? (l as { startsOn?: unknown; endsOn?: unknown }) : null
  const startsOn = suppliedDate(last?.startsOn)
  const endsOn = suppliedDate(last?.endsOn)
  const ch: CompaniesHouseAccountsFacts = {
    chLastAccountsPeriod: startsOn && endsOn ? { startsOn, endsOn } : null,
    chAccountsNextMadeUpTo: suppliedDate(supplied.chAccountsNextMadeUpTo),
    chAccountsNextDue: suppliedDate(f.chAccountsNextDue)
  }
  return ch.chLastAccountsPeriod || ch.chAccountsNextMadeUpTo || ch.chAccountsNextDue ? ch : null
}

/**
 * H15: the notes crossCheckCompaniesHouse() gives the live clients'
 * periods of account and accounts due dates as they stand, as the
 * Accounting periods card lists them: `ch_period_differs` for a period
 * Companies House holds otherwise, `ch_due_differs` for an accounts due
 * date it gives otherwise (the date on file being the period's accounts
 * row's when there is one, open rows first, so an override of Companies
 * House's date ends it). Each note is one period. A client with no year
 * end in use has no periods to compare; nothing is applied (OD-27 (a)).
 */
function companiesHouseDiffers(db: Db, now: Date): number {
  const compared = new Map<number, { inputs: PeriodInputs; ch: CompaniesHouseAccountsFacts }>()
  for (const [clientId, f] of liveFacts(db, now)) {
    const ch = companiesHouseAccounts(f)
    const inUse = ch ? yearEndInUse(f) : null
    if (ch && inUse) compared.set(clientId, { ch, inputs: { yearEnd: inUse.yearEnd, incorporated: f.incorporationDate, recorded: f.accountingPeriods ?? [], anchors: f.accountsOnFile ?? [] } })
  }
  if (!compared.size) return 0
  const accounts = new Map<number, Array<{ periodEnd: CivilDate; dueDate: CivilDate }>>()
  for (const r of all<{ client_id: number; periodEnd: CivilDate; dueDate: CivilDate }>(
    db,
    `SELECT client_id, period_end AS periodEnd, due_date AS dueDate FROM deadlines
     WHERE kind = 'accounts' AND status != 'not_needed' AND client_id IN (${IDS})
     ORDER BY client_id, status = 'open' DESC, id`,
    JSON.stringify([...compared.keys()])
  )) {
    const rows = accounts.get(r.client_id) ?? []
    rows.push({ periodEnd: r.periodEnd, dueDate: r.dueDate })
    accounts.set(r.client_id, rows)
  }
  const today = todayInLondon(now)
  let count = 0
  for (const [clientId, { inputs, ch }] of compared) count += crossCheckCompaniesHouse(inputs, ch, today, accounts.get(clientId) ?? []).length
  return count
}

// ── HMRC's data readiness (07 §29.3) ────────────────────────────────────────

const presentIn = (column: string): string => `coalesce(trim(${column}), '') <> ''`

/** Live clients with a running VAT service and no VAT number that passes checkVatNumber (src/shared/domain/references.ts). */
function vatNoValidVrn(db: Db): number {
  const rows = all<{ vat_number: string | null }>(db, `SELECT c.vat_number FROM clients c WHERE ${LIVE} AND ${runningService('vat')}`)
  return rows.filter((r) => !r.vat_number?.trim() || checkVatNumber(r.vat_number).verdict !== 'valid').length
}

/** VAT numbers on more than one live client, matched in the tidy form checkVatNumber gives a valid one. */
function vatNumberShared(db: Db): number {
  const rows = all<{ vat_number: string }>(db, `SELECT c.vat_number FROM clients c WHERE ${LIVE} AND ${presentIn('c.vat_number')}`)
  const holders = new Map<string, number>()
  for (const r of rows) {
    const checked = checkVatNumber(r.vat_number)
    if (checked.verdict === 'valid') holders.set(checked.value, (holders.get(checked.value) ?? 0) + 1)
  }
  return [...holders.values()].filter((n) => n > 1).length
}

const mtdNoNino = (db: Db): number => one(db, `SELECT count(*) AS n FROM clients c WHERE ${LIVE} AND ${runningService('mtd_income_tax')} AND NOT ${presentIn('c.nino_enc')}`)

const vatNoRegistrationDate = (db: Db): number => one(db, `SELECT count(*) AS n FROM clients c WHERE ${LIVE} AND ${runningService('vat')} AND c.vat_registered_on IS NULL`)

const mtdNoPostcode = (db: Db): number => one(db, `SELECT count(*) AS n FROM clients c WHERE ${LIVE} AND ${runningService('mtd_income_tax')} AND NOT ${presentIn('c.postcode')}`)

// ── Coverage: each client's latest and next period (07 §29.7) ───────────────

/** The rules are asked for periods ending this many years back… */
const COVERAGE_YEARS_BACK = 2
/** …to this many months ahead, as the plan asks them (src/shared/domain/deadline-plan.ts), to see which kinds a client's services and registers give. */
const COVERAGE_MONTHS_AHEAD = 42

/** The periods ending in which coverage, and H14, ask the rules about. */
function coverageRange(today: CivilDate): { from: CivilDate; to: CivilDate } {
  return { from: addYears(today, -COVERAGE_YEARS_BACK), to: addMonths(today, COVERAGE_MONTHS_AHEAD) }
}

/** An HMRC-confirmed row's rule: 'vat.hmrc@2026.12', 'sa.hmrc@…' (07 §27.1). A retired row's or an override's prefix ('retired:', 'manual:override:') keeps it from matching. */
const HMRC_RULE = /^[\w.]+\.hmrc@/

const ORIGIN_LABEL: Record<DeadlineRow['origin'], CoverageOrigin> = { generated: 'rule', imported: 'import', manual: 'manual' }

/** Where a stored row came from, as coverage labels it: HMRC by its rule, otherwise by its origin. */
const coverageOrigin = (r: { origin: DeadlineRow['origin']; rule: string }): CoverageOrigin => (HMRC_RULE.test(r.rule) ? 'hmrc' : ORIGIN_LABEL[r.origin])

/** The kinds a plan problem keeps the rules from working out: the Corporation Tax service gives the payment as well as the return. */
const problemKinds = (p: PlanProblem): DeadlineKind[] => (p.kind === 'ct600' ? ['ct600', 'ct_payment'] : [p.kind])

/** Rows that count: not kept as history, and not retired by the rules (kept as not needed only because a person had worked on them). */
const COUNTED_ROW = `d.historic = 0 AND NOT (d.status = 'not_needed' AND d.origin = 'generated' AND substr(d.rule, 1, ${RETIRED_RULE_PREFIX.length}) = '${RETIRED_RULE_PREFIX}')`

/** Of the live clients' counted rows that `where` selects, the first of each client and kind in `order`, by 'client|kind'. */
function firstOfEach(db: Db, where: string, order: string, today: CivilDate): Map<string, CoveragePeriod> {
  const rows = all<{ client_id: number; kind: DeadlineKind; id: number; period_end: CivilDate; due_date: CivilDate; status: DeadlineStatus; origin: DeadlineRow['origin']; rule: string }>(
    db,
    `SELECT client_id, kind, id, period_end, due_date, status, origin, rule FROM (
       SELECT d.client_id, d.kind, d.id, d.period_end, d.due_date, d.status, d.origin, d.rule,
              row_number() OVER (PARTITION BY d.client_id, d.kind ORDER BY ${order}) AS n
       FROM deadlines d JOIN clients c ON c.id = d.client_id
       WHERE ${LIVE} AND ${COUNTED_ROW} AND ${where})
     WHERE n = 1`,
    today
  )
  return new Map(rows.map((r) => [`${r.client_id}|${r.kind}`, { deadlineId: r.id, periodEnd: r.period_end, dueDate: r.due_date, status: r.status, from: coverageOrigin(r) }]))
}

/**
 * Every live client's latest and next period of each kind its services and
 * registers give, labelled, with the plan problems' reason when one is
 * missing, on `now`'s London day (see the top of this file). Reads only.
 */
export function deadlineCoverage(db: Db, now: Date = new Date()): DeadlineCoverage {
  const today = todayInLondon(now)
  const range = coverageRange(today)
  const latest = firstOfEach(db, 'd.period_end <= ?', 'd.period_end DESC, d.due_date DESC, d.id DESC', today)
  const next = firstOfEach(db, "d.status = 'open' AND d.period_end > ?", 'd.period_end, d.due_date, d.id', today)
  const clients = all<ClientFactsRow>(db, `SELECT ${CLIENT_FACT_COLUMNS} ${CLIENT_FACT_FROM} WHERE ${LIVE} ORDER BY c.id`)
  const lines: CoverageLine[] = []
  let covered = 0
  for (const [clientId, f] of loadFacts(db, clients, now)) {
    const facts = deadlineFacts(f)
    const reasons = new Map<DeadlineKind, string>()
    for (const problem of deadlinePlanProblems(facts)) for (const kind of problemKinds(problem)) if (!reasons.has(kind)) reasons.set(kind, problem.need)
    const kinds = [...new Set([...deadlineOccurrences(facts, range).map((o) => o.kind), ...reasons.keys()])].sort((a, b) => kindOrder(a) - kindOrder(b))
    if (kinds.length) covered += 1
    for (const kind of kinds) {
      const l = latest.get(`${clientId}|${kind}`) ?? null
      const n = next.get(`${clientId}|${kind}`) ?? null
      lines.push({ clientId, kind, latest: l, next: n, reason: l && n ? null : (reasons.get(kind) ?? null) })
    }
  }
  return { today, clients: covered, lines }
}

const noPeriods = (): CoverageOriginCounts => ({ hmrc: 0, rule: 0, import: 0, manual: 0, none: 0 })

/** Coverage counted for the health check: by kind, the clients with neither period nor a reason, and the reasons given. Never a client's id. */
function coverageCounts(coverage: DeadlineCoverage): DeadlineCoverageCounts {
  const kinds = new Map<DeadlineKind, DeadlineCoverageKind>()
  const reasons = new Map<string, Set<number>>()
  const unexplained = new Set<number>()
  for (const line of coverage.lines) {
    let k = kinds.get(line.kind)
    if (!k) kinds.set(line.kind, (k = { kind: line.kind, clients: 0, latest: noPeriods(), next: noPeriods(), neither: { explained: 0, unexplained: 0 } }))
    k.clients += 1
    k.latest[line.latest?.from ?? 'none'] += 1
    k.next[line.next?.from ?? 'none'] += 1
    if (line.reason) reasons.set(line.reason, (reasons.get(line.reason) ?? new Set<number>()).add(line.clientId))
    if (line.latest || line.next) continue
    if (line.reason) k.neither.explained += 1
    else {
      k.neither.unexplained += 1
      unexplained.add(line.clientId)
    }
  }
  return {
    clients: coverage.clients,
    unexplained: unexplained.size,
    kinds: [...kinds.values()].sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind)),
    reasons: [...reasons].map(([text, ids]) => ({ text, count: ids.size })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
  }
}

// ── The background deadline check is alive (07 §29.2, C6.18d) ───────────────

/** Where the background deadline check records when it last finished: the settings value `compliance.deadlineCheck.lastRunAt`, an ISO time. */
export const DEADLINE_CHECK_LAST_RUN = { group: 'compliance', key: 'deadlineCheck.lastRunAt' } as const

/** The check runs every six hours; more than this since it last finished, while it runs, is late. */
export const DEADLINE_CHECK_LATE_AFTER_MS = 7 * 60 * 60_000

const HOUR_MS = 60 * 60_000

const timeOf = (value: unknown): number | null => {
  const t = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(t) ? t : null
}

/** The settings value (always JSON: the table checks it), read through the read-only guard; anything but a time is taken as none. */
function lastRunAt(db: Db): string | null {
  const row = all<{ value: string }>(db, 'SELECT value FROM settings WHERE "group" = ? AND key = ?', DEADLINE_CHECK_LAST_RUN.group, DEADLINE_CHECK_LAST_RUN.key)[0]
  const value: unknown = row ? JSON.parse(row.value) : null
  return timeOf(value) === null ? null : (value as string)
}

/**
 * When the check last finished and, if it is running (`runningSince`, the
 * time it started), whether that is late, with the whole hours since the
 * later of its last finish and its start. Not running, it can't be late:
 * a closed app runs nothing.
 */
function deadlineCheckRun(db: Db, now: Date, runningSince: Date | null | undefined): DeadlineCheckRun & { hours: number } {
  const last = lastRunAt(db)
  if (!runningSince) return { lastRunAt: last, late: false, hours: 0 }
  const since = Math.max(timeOf(last) ?? -Infinity, runningSince.getTime())
  const gone = now.getTime() - since
  const late = gone > DEADLINE_CHECK_LATE_AFTER_MS
  return { lastRunAt: last, late, hours: late ? Math.floor(gone / HOUR_MS) : 0 }
}

// ── The check ───────────────────────────────────────────────────────────────

export interface DeadlineHealthOptions {
  /** When the background deadline check started running (the app opened, the database unlocked); absent or null when it isn't. */
  checkRunningSince?: Date | null
}

/** The deadline health check on `now`'s London day: counts only, and nothing written. */
export function deadlineHealth(db: Db, now: Date = new Date(), options: DeadlineHealthOptions = {}): DeadlineHealth {
  const today = todayInLondon(now)
  const { hours, ...backgroundCheck } = deadlineCheckRun(db, now, options.checkRunningSince)
  const inSection =
    (section: DeadlineHealthSection) =>
    (id: DeadlineHealthCheckId, causes: string[], title: string, unit: DeadlineHealthUnit, result: number | Pick<DeadlineHealthCheck, 'count' | 'parts'>): DeadlineHealthCheck =>
      typeof result === 'number' ? { id, section, causes, title, unit, count: result, parts: [] } : { id, section, causes, title, unit, ...result }
  const counted = inSection('deadlines')
  const readiness = inSection('hmrc_readiness')
  const HMRC_READINESS = ['07 §29.3']
  const manual = manualRowsAgainstRules(db, now)
  const stopped = rowsAfterStop(db, now)
  return {
    today,
    checks: [
      counted('H1', ['DC-1'], 'No VAT periods: the workbook’s text for them could not be read', 'clients', h1(db)),
      counted('H2', ['DC-3'], 'A VAT number, VAT periods or imported VAT returns, but no VAT service', 'clients', h2(db)),
      counted('H2b', ['DC-3'], 'The same VAT evidence, with the VAT service recorded as not running: check by hand', 'clients', h2b(db)),
      counted('H3', ['DC-4'], 'No VAT periods, though the client’s own VAT period ends settle them', 'clients', h3(db)),
      counted('H4', ['DC-2', 'DC-14'], 'VAT periods that contradict the months of an imported VAT return', 'clients', h4(db)),
      counted('H5', ['DC-6', 'DC-7'], 'Open deadlines, by kind, where they came from and when they are due', 'deadlines', h5(db, today)),
      counted('H6', ['DC-5'], 'A gap between the last imported period and the first worked-out one', 'clients', h6(db)),
      counted('H7', ['DC-10'], 'Imported deadlines whose service isn’t running, so they won’t recur', 'clients', h7(db)),
      counted('H8', ['DC-12'], 'Two open deadlines for one obligation', 'pairs', h8(db)),
      counted('year_end_missing', ['DC-13'], 'No year end, though the accounts, Corporation Tax or annual VAT service needs one', 'clients', yearEndMissing(db)),
      counted('cs_off_cycle', ['DC-9'], 'An open confirmation statement off the Companies House cycle', 'clients', csOffCycle(db, now)),
      counted('sa_no_route', ['DC-15'], 'Registered for Self Assessment, with no Self Assessment service and no own-agent filing route', 'clients', saNoRoute(db)),
      counted('paye_gives_nothing', ['DC-16'], 'PAYE schemes of unknown status that give no payroll year end', 'schemes', payeGivesNothing(db)),
      counted('ct_without_service', ['DC-11'], 'A Corporation Tax UTR or imported Corporation Tax deadlines, but no Corporation Tax service', 'clients', ctWithoutService(db)),
      counted('vat_period_month_out', ['DC-14'], 'Imported VAT returns whose period end, worked back from a due date after the 7th, is a month late', 'deadlines', vatPeriodMonthOut(db)),
      counted('H14', ['DC-17'], 'Periods of account taken as shortened, as the year end changed after accounts on file: check them with Companies House', 'periods', periodsAssumed(db, now)),
      counted('H16', ['DC-8'], 'An annual deadline with no row for the period under way', 'clients', periodsUnderWayMissing(db, now)),
      counted('H17', ['DC-20'], 'A deadline filed or not needed with no next one on the list, though the rules give one', 'clients', successorsMissing(db, now)),
      counted('H18', ['07 §36.4'], 'Confirmation statements filed more than 14 days before their made-up-to date: probably made up early with no date recorded', 'deadlines', csFiledEarly(db)),
      counted('H12', ['07 §36.6'], 'Deadlines kept by hand that the rules don’t give: check the client’s services and dates', 'deadlines', manual.manual_off_rules),
      counted('H13', ['07 §36.6'], 'Deadlines kept by hand with a due date the rules work out differently, overrides included', 'deadlines', manual.override_stale),
      counted('H9', ['07 §36.5'], 'Deadlines worked out by the rules for a period opening after the business stopped', 'deadlines', stopped.H9),
      counted('H9a', ['07 §36.8'], 'HMRC still expects a return for a period opening after the business stopped: check it with HMRC', 'deadlines', stopped.H9a),
      counted('H9b', ['07 §36.5'], 'Deadlines from the workbook or added by hand for a period opening after the business stopped: check they are still needed', 'deadlines', stopped.H9b),
      counted('H10', ['07 §36.5'], 'Ceased or dissolved clients with no date the business stopped: add it with Stop deadlines…', 'clients', windingDownUndated(db)),
      counted('H11', ['07 §36.5'], 'Former clients with open deadlines, hidden from every list', 'clients', formerClientsHidden(db)),
      counted('H15', ['07 §36.7'], 'Periods of account or accounts due dates that differ from Companies House’s: check them on the client’s Accounting periods card', 'periods', companiesHouseDiffers(db, now)),
      counted('deadline_check_late', ['07 §29.2'], 'The background deadline check hasn’t finished in the last 7 hours while the app was open', 'hours', hours),
      readiness('vat_no_valid_vrn', HMRC_READINESS, 'A running VAT service, and no valid VAT number', 'clients', vatNoValidVrn(db)),
      readiness('vat_number_shared', HMRC_READINESS, 'VAT numbers on more than one live client', 'vat_numbers', vatNumberShared(db)),
      readiness('mtd_no_nino', HMRC_READINESS, 'Making Tax Digital for Income Tax, and no National Insurance number', 'clients', mtdNoNino(db)),
      readiness('vat_no_registration_date', HMRC_READINESS, 'A running VAT service, and no VAT registration date', 'clients', vatNoRegistrationDate(db)),
      readiness('mtd_no_postcode', HMRC_READINESS, 'Making Tax Digital for Income Tax, and no postcode', 'clients', mtdNoPostcode(db))
    ],
    coverage: coverageCounts(deadlineCoverage(db, now)),
    backgroundCheck
  }
}
