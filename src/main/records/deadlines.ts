/**
 * Open deadlines — the one list Home's figures and Compliance → Deadlines both
 * read, so their numbers always agree.
 *
 * Two sources, never counted twice:
 *   register  compliance_periods: every obligation the master workbook brought
 *             in (accounts, CT, VAT, self assessment, payroll…), with its own
 *             status and person
 *   client    the due dates on the client record itself (accounts, CT return,
 *             confirmation statement, VAT, self assessment) — kept up to date
 *             by Companies House checks and by hand. One shows only when the
 *             register has no open period with a due date for that obligation,
 *             and no period at all with that same due date (so a filed period
 *             whose date was never cleared from the client record stays filed).
 *
 * Whose a deadline is: the person on the deadline itself, else the client's.
 * Staff see the deadlines of their own clients. Clients that have left or been
 * dissolved have no open deadlines.
 */
import type { Database } from 'better-sqlite3-multiple-ciphers'
import type { DeadlineQuery, ObligationType, OpenDeadline } from '../../shared/types'
import { OBLIGATION_LABELS } from '../../shared/types'
import { clientForActor, UserFacingError, type Actor } from '../access/policy'
import { localDate } from './common'
import { currentClientSql } from './current'

/** The client record's own due-date columns, and the obligation each one is. */
const CLIENT_COLUMNS: ReadonlyArray<[column: string, obligation: ObligationType]> = [
  ['accounts_due', 'annual_accounts'],
  ['ct_next_due', 'ct600'],
  ['conf_stmt_due', 'confirmation_statement'],
  ['vat_due', 'vat_return'],
  ['next_sa_due', 'self_assessment']
]

const ISO_DATE = "GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]*'"
/** Clients the practice acts for now (src/shared/client-status.ts): no-longer clients are left out of everyday work. */
const LIVE = currentClientSql('c')
const OPEN = "cp.archived = 0 AND cp.filed_date IS NULL AND cp.status NOT IN ('filed', 'not_applicable')"

const addDays = (iso: string, days: number): string => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const daysFrom = (from: string, to: string): number => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000)

/** Checks a query sent by a screen; anything left out takes its default. */
function readQuery(q: unknown): Required<Pick<DeadlineQuery, 'withinDays' | 'includeOverdue'>> & Pick<DeadlineQuery, 'person' | 'obligation' | 'clientRef'> {
  const query = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>
  const within = query.withinDays === undefined ? 90 : query.withinDays
  if (typeof within !== 'number' || !Number.isInteger(within) || within < 0 || within > 3650) throw new UserFacingError('Choose how far ahead to look: 0 to 3650 days.')
  if (query.includeOverdue !== undefined && typeof query.includeOverdue !== 'boolean') throw new UserFacingError('Choose whether to include overdue deadlines.')
  if (query.person !== undefined && query.person !== null && (typeof query.person !== 'string' || query.person.length > 200)) throw new UserFacingError('Choose whose deadlines to show.')
  if (query.obligation !== undefined && !(typeof query.obligation === 'string' && query.obligation in OBLIGATION_LABELS)) throw new UserFacingError('Choose a kind of deadline from the list.')
  if (query.clientRef !== undefined && (typeof query.clientRef !== 'string' || query.clientRef === '' || query.clientRef.length > 64)) throw new UserFacingError('That isn’t a client reference.')
  return {
    withinDays: within,
    includeOverdue: query.includeOverdue !== false,
    person: query.person as string | null | undefined,
    obligation: query.obligation as ObligationType | undefined,
    clientRef: query.clientRef as string | undefined
  }
}

/** Open deadlines due within `withinDays` (and overdue ones, unless left out), soonest first. */
export function openDeadlines(db: Database, actor: Actor, query?: unknown, today: string = localDate()): OpenDeadline[] {
  const q = readQuery(query)
  const until = addDays(today, q.withinDays)
  const staff = actor.role === 'staff'

  // Each part's SQL with its parameters, in the order they appear.
  type Part = { sql: string; params: unknown[] }
  const window = (expr: string): Part =>
    q.includeOverdue
      ? { sql: `substr(${expr}, 1, 10) <= ?`, params: [until] }
      : { sql: `substr(${expr}, 1, 10) <= ? AND substr(${expr}, 1, 10) >= ?`, params: [until, today] }
  // Staff: their own clients'. One client: that client's, if the person may see it.
  if (q.clientRef !== undefined) clientForActor(db, q.clientRef, actor)
  const mine: Part = {
    sql: `${staff ? ' AND c.assigned_to = ?' : ''}${q.clientRef !== undefined ? ' AND c.ref = ?' : ''}`,
    params: [...(staff ? [actor.name] : []), ...(q.clientRef !== undefined ? [q.clientRef] : [])]
  }

  const register = (): Part => {
    const w = window('cp.due_date')
    return {
      sql: `
      SELECT 'p' || cp.id AS key, 'register' AS source, c.id AS client_id, c.ref AS client_ref, c.client_name,
             cp.obligation, cp.period_end, cp.tax_year, substr(cp.due_date, 1, 10) AS due_date, cp.status,
             COALESCE(NULLIF(trim(cp.assigned_to), ''), NULLIF(trim(c.assigned_to), '')) AS person
        FROM compliance_periods cp JOIN clients c ON c.ref = cp.client_ref
       WHERE ${OPEN} AND cp.due_date ${ISO_DATE} AND ${LIVE} AND ${w.sql}${mine.sql}`,
      params: [...w.params, ...mine.params]
    }
  }

  // `column` is one of CLIENT_COLUMNS, never input.
  const fromClient = (column: string, obligation: ObligationType): Part => {
    const w = window(`c.${column}`)
    return {
      sql: `
      SELECT 'c' || c.id || '-' || ? AS key, 'client' AS source, c.id AS client_id, c.ref AS client_ref, c.client_name,
             ? AS obligation, NULL AS period_end, NULL AS tax_year, substr(c.${column}, 1, 10) AS due_date, NULL AS status,
             NULLIF(trim(c.assigned_to), '') AS person
        FROM clients c
       WHERE c.${column} ${ISO_DATE} AND ${LIVE} AND ${w.sql}${mine.sql}
         AND NOT EXISTS (
           SELECT 1 FROM compliance_periods cp
            WHERE cp.client_ref = c.ref AND cp.obligation = ?
              AND ((${OPEN} AND cp.due_date IS NOT NULL) OR substr(cp.due_date, 1, 10) = substr(c.${column}, 1, 10)))`,
      params: [obligation, obligation, ...w.params, ...mine.params, obligation]
    }
  }

  const parts = [register(), ...CLIENT_COLUMNS.filter(([, o]) => !q.obligation || o === q.obligation).map(([col, o]) => fromClient(col, o))]
  const filters: Part[] = []
  if (q.obligation) filters.push({ sql: 'obligation = ?', params: [q.obligation] })
  if (q.person === null) filters.push({ sql: 'person IS NULL', params: [] })
  else if (q.person !== undefined) filters.push({ sql: 'lower(person) = lower(?)', params: [q.person.trim()] })

  const sql =
    `SELECT * FROM (${parts.map((p) => p.sql).join(' UNION ALL ')})` +
    (filters.length ? ` WHERE ${filters.map((f) => f.sql).join(' AND ')}` : '') +
    ' ORDER BY due_date, client_name COLLATE NOCASE, obligation'
  const params = [...parts.flatMap((p) => p.params), ...filters.flatMap((f) => f.params)]
  const rows = db.prepare(sql).all(...params) as Array<Omit<OpenDeadline, 'days'>>
  return rows.map((r) => ({ ...r, days: daysFrom(today, r.due_date) }))
}
