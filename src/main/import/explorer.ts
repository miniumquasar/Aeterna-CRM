/**
 * Read-only access to every register, driven by the data dictionary
 * (src/shared/contracts/import-dictionary.ts).
 *
 *   - Only tables the dictionary describes, and only those the person may browse.
 *   - Column names come from the database itself, never from the screen.
 *   - Hidden columns never leave this process; sealed columns leave only as
 *     'held' or null; masked columns leave as their last two characters and
 *     can't be searched or sorted (so they can't be probed).
 *   - Money columns leave as whole pence, marked so the screen shows pounds;
 *     they sort, but free-text search skips them.
 *   - Staff see their own clients' rows only, including through a parent
 *     table (payroll years, invoice lines) and through two (a tag on a
 *     file, by the file's record and its folder).
 */
import type { RegisterCatalogue, RegisterColumn, RegisterPage, RegisterQuery, RegisterValue } from '@shared/contracts/import'
import { REGISTER_MAX_PAGE_SIZE, REGISTER_PAGE_SIZE } from '@shared/contracts/import'
import { DICTIONARY_DOMAINS, DICTIONARY_TABLES, columnLabel, columnTreatment, maskValue, tableSpec, type TableSpec } from '@shared/contracts/import-dictionary'
import { roleAtLeast, type Actor } from '@shared/domain/roles'
import { assertClientAccess, seesAllClients } from '../access/policy'
import type { Db } from '../db/connection'
import { UserFacingError } from '../ipc/errors'
import { optionalInteger, optionalText, record } from '../ipc/input'

const quote = (identifier: string): string => `"${identifier.replace(/"/g, '""')}"`

const mayBrowse = (spec: TableSpec, actor: Actor): boolean => spec.browse === 'everyone' || (spec.browse === 'managers' && roleAtLeast(actor.role, 'manager'))

function tableExists(db: Db, table: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined
}

function columnsOf(db: Db, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as Array<{ name: string }>).map((c) => c.name)
}

export interface Where {
  sql: string
  params: unknown[]
}

/**
 * Restricts rows to one client and/or to a member of staff's clients. Null
 * when a client filter is asked of a table that has no client link.
 * Exported for its test, which follows a link no described table has yet.
 */
export function clientScope(spec: TableSpec, actor: Actor, clientId: number | null): Where | null {
  const staff = !seesAllClients(actor)
  if (clientId === null && !staff) return { sql: '', params: [] }
  if (!spec.client) return clientId !== null ? null : { sql: '', params: [] } // practice lists: no client to scope by
  const conditions: Where[] = []
  if (clientId !== null) conditions.push({ sql: '?', params: [clientId] })
  if (staff) conditions.push({ sql: 'SELECT id FROM clients WHERE assigned_to = ?', params: [actor.id] })
  const link = spec.client
  const parts = conditions.map((c): Where => {
    if (link.kind === 'column') {
      const main = `t.${quote(link.column)} IN (${c.sql})`
      if (!spec.alsoClient) return { sql: main, params: [...c.params] }
      return { sql: `(${main} OR t.${quote(spec.alsoClient)} IN (${c.sql}))`, params: [...c.params, ...c.params] }
    }
    // The parent's rows that are these clients': by its own column, or through the table that column names a row of.
    const far = link.through
    const theirs = far ? `SELECT ${quote(far.key)} FROM ${quote(far.table)} WHERE ${quote(far.clientColumn)} IN (${c.sql})` : c.sql
    return { sql: `t.${quote(link.column)} IN (SELECT ${quote(link.key)} FROM ${quote(link.table)} WHERE ${quote(link.clientColumn)} IN (${theirs}))`, params: [...c.params] }
  })
  return { sql: parts.map((p) => p.sql).join(' AND '), params: parts.flatMap((p) => p.params) }
}

const toValue = (v: unknown): RegisterValue => {
  if (v === null || v === undefined) return null
  if (typeof v === 'number' || typeof v === 'string') return v
  if (typeof v === 'bigint') return Number(v)
  if (typeof v === 'boolean') return v ? 1 : 0
  if (v instanceof Uint8Array) return '[binary]'
  return String(v)
}

function specFor(db: Db, table: unknown, actor: Actor): TableSpec {
  const spec = typeof table === 'string' ? tableSpec(table) : undefined
  if (!spec || !mayBrowse(spec, actor) || !tableExists(db, spec.table)) throw new UserFacingError('not_found', 'That register isn’t available.')
  return spec
}

function shownColumns(db: Db, spec: TableSpec): RegisterColumn[] {
  return columnsOf(db, spec.table)
    .filter((c) => columnTreatment(spec.table, c) !== 'hidden')
    .map((c) => {
      const treatment = columnTreatment(spec.table, c) as RegisterColumn['treatment']
      return { name: c, label: columnLabel(spec.table, c), treatment, sortable: treatment !== 'masked' && treatment !== 'sealed' }
    })
}

/** Every register the person may browse, grouped by domain, with row counts in their scope. */
export function catalogue(db: Db, actor: Actor): RegisterCatalogue {
  return {
    domains: DICTIONARY_DOMAINS.map((d) => ({
      key: d.key,
      label: d.label,
      description: d.description,
      tables: DICTIONARY_TABLES.filter((t) => t.domain === d.key && mayBrowse(t, actor) && tableExists(db, t.table)).map((t) => {
        const scope = clientScope(t, actor, null) as Where
        const n = db.prepare(`SELECT COUNT(*) AS n FROM ${quote(t.table)} t${scope.sql ? ` WHERE ${scope.sql}` : ''}`).get(...scope.params) as { n: number }
        return { table: t.table, label: t.label, grain: t.grain, description: t.description, rows: n.n, clientLinked: t.client !== undefined }
      })
    })).filter((d) => d.tables.length > 0),
    described: DICTIONARY_TABLES.length
  }
}

/** One page of a register. */
export function readRegister(db: Db, actor: Actor, req: RegisterQuery | undefined): RegisterPage {
  const body = record(req)
  const spec = specFor(db, body.table, actor)
  const columns = shownColumns(db, spec)
  const searchable = new Set(columns.filter((c) => c.treatment === 'shown' || c.treatment === 'date' || c.treatment === 'instant').map((c) => c.name))
  const sortable = new Set(columns.filter((c) => c.sortable).map((c) => c.name))

  const clientId = body.clientId === null || body.clientId === undefined || body.clientId === '' ? null : optionalInteger(body.clientId, 'clientId', 'The client', { min: 1 })
  let client: RegisterPage['client'] = null
  if (clientId !== null) {
    assertClientAccess(db, actor, clientId)
    client = (db.prepare('SELECT id, code, name FROM clients WHERE id = ?').get(clientId) as RegisterPage['client']) ?? null
  }
  const where: Where[] = []
  const scope = clientScope(spec, actor, clientId)
  if (scope === null) throw new UserFacingError('invalid', 'That register isn’t kept per client.', 'clientId')
  if (scope.sql) where.push(scope)

  const search = (optionalText(body.search, 'search', 'The search', { max: 100 }) ?? '').trim()
  if (search && searchable.size) {
    const like = `%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
    where.push({ sql: `(${[...searchable].map((c) => `CAST(t.${quote(c)} AS TEXT) LIKE ? ESCAPE '\\'`).join(' OR ')})`, params: [...searchable].map(() => like) })
  }
  const whereSql = where.length ? ` WHERE ${where.map((w) => w.sql).join(' AND ')}` : ''
  const params = where.flatMap((w) => w.params)

  let order = ''
  const sort = body.sort && typeof body.sort === 'object' ? (body.sort as { column?: unknown; direction?: unknown }) : null
  if (sort && typeof sort.column === 'string') {
    if (!sortable.has(sort.column)) throw new UserFacingError('invalid', 'That column can’t be sorted.', 'sort')
    order = ` ORDER BY t.${quote(sort.column)} ${sort.direction === 'desc' ? 'DESC' : 'ASC'}, t.rowid`
  } else if (spec.orderBy && sortable.has(spec.orderBy)) {
    order = ` ORDER BY t.${quote(spec.orderBy)} ASC, t.rowid`
  }
  const limit = Math.min(REGISTER_MAX_PAGE_SIZE, Math.max(1, optionalInteger(body.limit, 'limit', 'The page size', { min: 1 }) ?? REGISTER_PAGE_SIZE))
  const offset = Math.max(0, optionalInteger(body.offset, 'offset', 'The page', { min: 0 }) ?? 0)

  const total = (db.prepare(`SELECT COUNT(*) AS n FROM ${quote(spec.table)} t${whereSql}`).get(...params) as { n: number }).n
  const select = columns.map((c) => `t.${quote(c.name)}`).join(', ')
  const raw = db
    .prepare(`SELECT ${select} FROM ${quote(spec.table)} t${whereSql}${order} LIMIT ? OFFSET ?`)
    .raw(true)
    .all(...params, limit, offset) as unknown[][]
  const rows = raw.map((r) => r.map((v, i) => (columns[i].treatment === 'masked' ? maskValue(v) : columns[i].treatment === 'sealed' ? (v === null || v === '' ? null : 'held') : toValue(v))))

  const link = spec.client
  return {
    table: spec.table,
    label: spec.label,
    grain: spec.grain,
    description: spec.description,
    columns,
    rows,
    total,
    offset,
    limit,
    clientColumn: link?.kind === 'column' && link.column !== 'id' && columns.some((c) => c.name === link.column) ? link.column : link?.kind === 'column' && link.column === 'id' ? 'id' : null,
    client
  }
}
