/**
 * The deadline health check: read-only counts that say whether the
 * deadlines the practice sees are complete and right and, where they
 * aren't, which known cause is behind it (07 §23.2, DC-1 to DC-16).
 * Taken before and after a re-import and every sync (07 §29.2, §29.3).
 * Owned by the compliance domain.
 *
 *   deadlineHealth(db, now)
 *       Runs the checks below over the live clients (liveClientsSql: the
 *       clients the practice acts for now, as 07 §23.4 defines them) on
 *       `now`'s London day, and returns counts only: each check's count,
 *       and how it breaks down where it does (by kind, by where the
 *       deadlines came from, by when they are due). H1 also gives the
 *       workbook's own VAT periods texts. Never a name, a code or an id.
 *       It writes nothing: every statement it prepares is checked to be
 *       read-only before it runs.
 *
 * The checks, in the order returned (ids are stable; later checks are
 * added to the end):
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
 *
 * H1 to H8 are the queries of 07 §23.4, with London's day in place of
 * date('now'). The checks of OD-46 (H9 onward, 07 §36) come with the tasks
 * that make what they count.
 */
import { liveClientsSql } from '@shared/domain/client-status'
import { addDays, addMonths, compareDates, parseCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { DEADLINE_KINDS, nextConfirmationDate, type DeadlineKind } from '@shared/domain/deadlines'
import type { Db } from '../../db/connection'
import { CLIENT_FACT_COLUMNS, CLIENT_FACT_FROM, loadFacts, type ClientFactsRow } from './facts'

// ── What it returns ─────────────────────────────────────────────────────────

export const DEADLINE_HEALTH_CHECKS = [
  'H1',
  'H2',
  'H2b',
  'H3',
  'H4',
  'H5',
  'H6',
  'H7',
  'H8',
  'year_end_missing',
  'cs_off_cycle',
  'sa_no_route',
  'paye_gives_nothing',
  'ct_without_service',
  'vat_period_month_out'
] as const
export type DeadlineHealthCheckId = (typeof DEADLINE_HEALTH_CHECKS)[number]

/** What a check counts. */
export type DeadlineHealthUnit = 'clients' | 'deadlines' | 'pairs' | 'schemes'

/** When an open deadline is due, from London's today (H5). */
export const DUE_BUCKETS = ['overdue', 'next_30_days', 'next_90_days', 'later'] as const
export type DueBucket = (typeof DUE_BUCKETS)[number]

/** One line of a check's breakdown: what it is about, and how many. */
export interface DeadlineHealthPart {
  kind?: DeadlineKind
  origin?: 'generated' | 'manual' | 'imported'
  bucket?: DueBucket
  /** H1 only: the VAT periods as the workbook wrote them. */
  text?: string
  count: number
}

export interface DeadlineHealthCheck {
  id: DeadlineHealthCheckId
  /** The causes of 07 §23.2 it measures. */
  causes: string[]
  /** What it counts, in a line. */
  title: string
  unit: DeadlineHealthUnit
  count: number
  /** How the count breaks down, where it does; empty otherwise. */
  parts: DeadlineHealthPart[]
}

export interface DeadlineHealth {
  /** The London day the counts are for. */
  today: CivilDate
  checks: DeadlineHealthCheck[]
}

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

// ── The check ───────────────────────────────────────────────────────────────

/** The deadline health check on `now`'s London day: counts only, and nothing written. */
export function deadlineHealth(db: Db, now: Date = new Date()): DeadlineHealth {
  const today = todayInLondon(now)
  const counted = (id: DeadlineHealthCheckId, causes: string[], title: string, unit: DeadlineHealthUnit, result: number | Pick<DeadlineHealthCheck, 'count' | 'parts'>): DeadlineHealthCheck =>
    typeof result === 'number' ? { id, causes, title, unit, count: result, parts: [] } : { id, causes, title, unit, ...result }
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
      counted('vat_period_month_out', ['DC-14'], 'Imported VAT returns whose period end, worked back from a due date after the 7th, is a month late', 'deadlines', vatPeriodMonthOut(db))
    ]
  }
}
