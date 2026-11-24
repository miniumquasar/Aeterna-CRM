/**
 * The audit log, read: a page at a time, newest first, narrowed by dates,
 * person, action, kind of record, client and words; each entry with the
 * fields it changed in words and the values before and after; the chain
 * check that names an entry changed, removed or added outside the app
 * (src/main/access/audit.ts does the checking); and a CSV export for an
 * inspection, which is itself recorded. Partners and managers only. Owned
 * by the aml domain; ported from the earlier build's security.ts.
 */
import type {
  AuditChainReport,
  AuditChangedField,
  AuditEntry,
  AuditExportResult,
  AuditPage,
  AuditQuery
} from '@shared/contracts/aml'
import { actionWords, auditWho, entityWords, fieldWords, fingerprintOf } from '@shared/domain/aml'
import type { PersonRef } from '@shared/contracts/clients'
import { compareDates, formatInstant, londonDateTime, type CivilDate } from '@shared/domain/dates'
import type { Actor } from '@shared/domain/roles'
import { AUDIT_HEAD_KEY, changedFields, recordChange, verifyAuditChain } from '../../access/audit'
import { requireRole } from '../../access/policy'
import { firmName } from '../../auth'
import type { BackupPlatform } from '../../backup/platform'
import type { Db } from '../../db/connection'
import { invalid } from '../../ipc/errors'
import { optionalDate, optionalText, record, requiredId } from '../../ipc/input'
import { licensedFileName } from '../../licence/gate'
import { writeStreamAtomic } from '../../system/atomic-write'
import { CSV_BOM, csvLine } from './csv'

const DEFAULT_LIMIT = 100
const MAX_LIMIT = 500
/** Values longer than this are shortened for the screen. */
const MAX_VALUE = 20_000
const MAX_CHANGED = 40

interface AuditDbRow {
  id: number
  actor_kind: 'user' | 'system'
  actor_id: number | null
  actor_name: string
  action: string
  entity: string
  entity_id: string | null
  client_id: number | null
  summary: string | null
  before_json: string | null
  after_json: string | null
  created_at: string
}

interface ReadQuery {
  from: CivilDate | null
  to: CivilDate | null
  actor: number | 'system' | null
  action: string | null
  entity: string | null
  clientId: number | null
  search: string | null
  beforeId: number | null
  limit: number
}

function readQuery(req: AuditQuery | undefined): ReadQuery {
  const body = req ? record(req) : {}
  const from = optionalDate(body.from, 'from', 'The first day')
  const to = optionalDate(body.to, 'to', 'The last day')
  if (from && to && compareDates(from, to) > 0) throw invalid('The first day is after the last.', 'to')
  let actor: number | 'system' | null = null
  if (body.actor === 'system') actor = 'system'
  else if (body.actor !== undefined && body.actor !== null && body.actor !== '') actor = requiredId(body.actor, 'actor', 'The person')
  const limit = body.limit === undefined || body.limit === null ? DEFAULT_LIMIT : Math.min(MAX_LIMIT, requiredId(body.limit, 'limit', 'The number of entries'))
  return {
    from,
    to,
    actor,
    action: optionalText(body.action, 'action', 'The action', { max: 100 }),
    entity: optionalText(body.entity, 'entity', 'The kind of record', { max: 100 }),
    clientId: body.clientId === undefined || body.clientId === null ? null : requiredId(body.clientId, 'clientId', 'The client'),
    search: optionalText(body.search, 'search', 'The search', { max: 200 }),
    beforeId: body.beforeId === undefined || body.beforeId === null ? null : requiredId(body.beforeId, 'beforeId', 'The place in the log'),
    limit
  }
}

/** The instant a UK day starts (midnight in London, as UTC), for comparing with stored times. */
export function londonDayStart(date: CivilDate): string {
  let t = Date.parse(`${date}T00:00:00Z`)
  const london = londonDateTime(t)
  // In summer, midnight UTC is already 01:00 in London: the day started an hour earlier.
  if (london.date === date && london.hour === 1) t -= 3_600_000
  else if (london.date !== date) t += 3_600_000
  return new Date(t).toISOString()
}

/** The instant after a UK day ends (the next day's start). */
export function londonDayEnd(date: CivilDate): string {
  const next = new Date(Date.parse(`${date}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  return londonDayStart(next)
}

const likeText = (s: string): string => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

function whereFor(q: ReadQuery): { sql: string; params: unknown[] } {
  const parts: string[] = []
  const params: unknown[] = []
  if (q.from) {
    parts.push('a.created_at >= ?')
    params.push(londonDayStart(q.from))
  }
  if (q.to) {
    parts.push('a.created_at < ?')
    params.push(londonDayEnd(q.to))
  }
  if (q.actor === 'system') parts.push("a.actor_kind = 'system'")
  else if (q.actor !== null) {
    parts.push('a.actor_id = ?')
    params.push(q.actor)
  }
  if (q.action) {
    parts.push('a.action = ?')
    params.push(q.action)
  }
  if (q.entity) {
    parts.push('a.entity = ?')
    params.push(q.entity)
  }
  if (q.clientId !== null) {
    parts.push('a.client_id = ?')
    params.push(q.clientId)
  }
  if (q.search) {
    const like = likeText(q.search)
    parts.push("(a.summary LIKE ? ESCAPE '\\' OR a.entity_id = ? OR a.actor_name LIKE ? ESCAPE '\\' OR a.before_json LIKE ? ESCAPE '\\' OR a.after_json LIKE ? ESCAPE '\\' OR a.action LIKE ? ESCAPE '\\')")
    params.push(like, q.search, like, like, like, like)
  }
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', params }
}

function parseJson(text: string | null): unknown {
  if (text === null) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** The fields whose value differs before and after, in words. A new or deleted record lists none. */
export function changesOf(before: unknown, after: unknown): AuditChangedField[] {
  if (!isObject(before) || !isObject(after)) return []
  const diff = changedFields(before, after)
  return Object.entries(diff)
    .slice(0, MAX_CHANGED)
    .map(([field, v]) => ({ field, label: fieldWords(field), before: v.before, after: v.after }))
}

function capValue(text: string | null): { value: unknown; truncated: boolean } {
  if (text === null) return { value: null, truncated: false }
  if (text.length > MAX_VALUE) return { value: `${text.slice(0, MAX_VALUE)}…`, truncated: true }
  return { value: parseJson(text), truncated: false }
}

type ClientLookup = (id: number) => { id: number; code: string; name: string } | null

function clientLookup(db: Db): ClientLookup {
  const cache = new Map<number, { id: number; code: string; name: string } | null>()
  const stmt = db.prepare('SELECT id, code, name FROM clients WHERE id = ?')
  return (id) => {
    if (!cache.has(id)) cache.set(id, (stmt.get(id) as { id: number; code: string; name: string } | undefined) ?? null)
    return cache.get(id) ?? null
  }
}

function toEntry(r: AuditDbRow, client: ClientLookup): AuditEntry {
  const before = capValue(r.before_json)
  const after = capValue(r.after_json)
  return {
    id: r.id,
    at: r.created_at,
    actor: { kind: r.actor_kind, id: r.actor_id, name: r.actor_name },
    who: auditWho({ kind: r.actor_kind, name: r.actor_name }),
    action: r.action,
    actionLabel: actionWords(r.action),
    entity: r.entity,
    entityLabel: entityWords(r.entity),
    entityId: r.entity_id,
    client: r.client_id === null ? null : client(r.client_id),
    summary: r.summary,
    changed: before.truncated || after.truncated ? [] : changesOf(before.value, after.value),
    before: before.value,
    after: after.value,
    truncated: before.truncated || after.truncated
  }
}

const COLUMNS = 'a.id, a.actor_kind, a.actor_id, a.actor_name, a.action, a.entity, a.entity_id, a.client_id, a.summary, a.before_json, a.after_json, a.created_at'

/** A page of the log, newest first, with the choices the filters offer. Managers and partners. */
export function auditPage(db: Db, actor: Actor, req: AuditQuery | undefined): AuditPage {
  requireRole(actor, 'manager', 'see the audit log')
  const q = readQuery(req)
  const w = whereFor(q)
  const paged = q.beforeId !== null ? `${w.sql ? `${w.sql} AND` : ' WHERE'} a.id < ?` : w.sql
  const rows = db.prepare(`SELECT ${COLUMNS} FROM audit_log a${paged} ORDER BY a.id DESC LIMIT ?`).all(...w.params, ...(q.beforeId !== null ? [q.beforeId] : []), q.limit + 1) as AuditDbRow[]
  const more = rows.length > q.limit
  const page = more ? rows.slice(0, q.limit) : rows
  const total = (db.prepare(`SELECT count(*) AS n FROM audit_log a${w.sql}`).get(...w.params) as { n: number }).n
  const people = db
    .prepare("SELECT actor_id AS id, max(actor_name) AS name, count(*) AS count FROM audit_log WHERE actor_kind = 'user' AND actor_id IS NOT NULL GROUP BY actor_id ORDER BY name COLLATE NOCASE")
    .all() as Array<PersonRef & { count: number }>
  const systemEntries = (db.prepare("SELECT count(*) AS n FROM audit_log WHERE actor_kind = 'system'").get() as { n: number }).n
  const actions = (db.prepare('SELECT action, count(*) AS count FROM audit_log GROUP BY action ORDER BY count DESC, action').all() as Array<{ action: string; count: number }>).map((a) => ({ ...a, label: actionWords(a.action) }))
  const entities = (db.prepare('SELECT entity, count(*) AS count FROM audit_log GROUP BY entity ORDER BY count DESC, entity').all() as Array<{ entity: string; count: number }>).map((e) => ({ ...e, label: entityWords(e.entity) }))
  const client = clientLookup(db)
  return {
    entries: page.map((r) => toEntry(r, client)),
    total,
    nextBeforeId: more ? page[page.length - 1].id : null,
    people,
    systemEntries,
    actions: actions.sort((a, b) => a.label.localeCompare(b.label, 'en-GB')),
    entities: entities.sort((a, b) => a.label.localeCompare(b.label, 'en-GB'))
  }
}

/** Runs the chain from the first entry and names what was changed outside the app. Managers and partners. */
export function checkAuditChain(db: Db, actor: Actor, now: Date): AuditChainReport {
  requireRole(actor, 'manager', 'check the audit log')
  const started = performance.now()
  const result = verifyAuditChain(db)
  const headRow = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(AUDIT_HEAD_KEY) as { value: string } | undefined
  let head: AuditChainReport['head'] = null
  if (headRow) {
    try {
      const v = JSON.parse(headRow.value) as { id?: number; hash?: string }
      if (typeof v.id === 'number' && typeof v.hash === 'string') {
        const at = (db.prepare('SELECT created_at FROM audit_log WHERE id = ?').get(v.id) as { created_at: string } | undefined)?.created_at ?? null
        head = { id: v.id, at: at ?? now.toISOString(), fingerprint: fingerprintOf(v.hash) }
      }
    } catch {
      head = null
    }
  }
  return {
    ok: result.ok,
    entries: result.entries,
    checkedAt: now.toISOString(),
    head,
    problem: result.ok ? null : { firstBadId: result.firstBadId, reason: result.reason, message: result.message },
    ms: Math.round(performance.now() - started)
  }
}

// ── CSV export ──────────────────────────────────────────────────────────────

/** Rows read, and written to the file, at a time by the CSV export. */
const EXPORT_PAGE = 2000

export const CSV_HEADER = ['Entry', 'When (UTC)', 'When (UK)', 'Who', 'Action', 'Kind of record', 'Record', 'Client code', 'Client', 'Summary', 'Fields changed', 'Before', 'After'] as const

export function csvRowFor(e: AuditEntry): unknown[] {
  const json = (v: unknown): string => (v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v))
  return [
    e.id,
    e.at,
    formatInstant(e.at),
    e.who,
    e.actionLabel,
    e.entityLabel,
    e.entityId ?? '',
    e.client?.code ?? '',
    e.client?.name ?? '',
    e.summary ?? '',
    e.changed.map((c) => c.label).join(', '),
    json(e.before),
    json(e.after)
  ]
}

/**
 * Every entry the filters match, newest first, as CSV where the person
 * chooses; written page by page beside the chosen name and then put in
 * place, so a failure never leaves half a file. The export is recorded in the log.
 */
export async function exportAuditCsv(db: Db, actor: Actor, req: AuditQuery | undefined, platform: BackupPlatform, now: Date): Promise<AuditExportResult> {
  requireRole(actor, 'manager', 'export the audit log')
  const q = readQuery({ ...(req ?? {}), beforeId: null, limit: undefined })
  const path = await platform.chooseSavePath({
    title: 'Save the audit log as CSV',
    defaultPath: licensedFileName('Audit log', 'csv', firmName(db), now),
    filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }]
  })
  if (!path) return { saved: false, path: null, entries: 0 }
  const w = whereFor(q)
  const client = clientLookup(db)
  const page = db.prepare(`SELECT ${COLUMNS} FROM audit_log a${w.sql ? `${w.sql} AND` : ' WHERE'} a.id < ? ORDER BY a.id DESC LIMIT ?`)
  const target = path.toLowerCase().endsWith('.csv') ? path : `${path}.csv`
  let entries = 0
  // Each page goes to the temporary file as it is read; the file is put in
  // place only once every page is written.
  writeStreamAtomic(
    target,
    (write) => {
      write(`${CSV_BOM}${csvLine(CSV_HEADER)}\r\n`)
      let before = Number.MAX_SAFE_INTEGER
      for (;;) {
        const rows = page.all(...w.params, before, EXPORT_PAGE) as AuditDbRow[]
        if (!rows.length) break
        write(rows.map((r) => `${csvLine(csvRowFor(toEntry(r, client)))}\r\n`).join(''))
        entries += rows.length
        before = rows[rows.length - 1].id
        if (rows.length < EXPORT_PAGE) break
      }
    },
    { mode: 0o600 }
  )
  const filters = Object.fromEntries(Object.entries({ from: q.from, to: q.to, actor: q.actor, action: q.action, entity: q.entity, clientId: q.clientId, search: q.search }).filter(([, v]) => v !== null))
  recordChange(
    db,
    actor,
    {
      action: 'audit.exportCsv',
      entity: 'audit_log',
      summary: `Saved ${entries === 1 ? '1 entry' : `${entries.toLocaleString('en-GB')} entries`} of the audit log as CSV`,
      after: { path: target, entries, filters }
    },
    now
  )
  return { saved: true, path: target, entries }
}
