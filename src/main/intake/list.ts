/**
 * The Enquiries list (block 11C, 08 §6). Owned by the intake domain.
 *
 * listEnquiries() answers one page of the enquiries this person may see that
 * match what was asked, how many match in all, and how many there are of each
 * status. A member of staff's answer holds their own and no others, in the
 * counts as in the rows (enquiryScopeSql()). The open ones are what it gives
 * unless something else is asked for, those something last happened to first.
 *
 * Reads only. The order is the database's: a column, up or down, then the
 * name, then the record, so a page is the same page each time it is asked for.
 */
import {
  ENQUIRY_PAGE_SIZE,
  ENQUIRY_SORT_KEYS,
  type EnquiryListItem,
  type EnquiryPage,
  type EnquirySort,
  type EnquirySortKey
} from '@shared/contracts/intake'
import type { ClientType } from '@shared/domain/clients'
import { ENQUIRY_SOURCES, ENQUIRY_STATUSES, OPEN_ENQUIRY_STATUSES, type EnquirySource, type EnquiryStatus } from '@shared/domain/intake'
import type { Actor } from '@shared/domain/roles'
import type { Db } from '../db/connection'
import type { EnquiriesRow } from '../db/schema.generated'
import { wordsMatchSql } from '../db/sql'
import { invalid } from '../ipc/errors'
import { optionalInteger, optionalOneOf, optionalText, record, requiredId } from '../ipc/input'
import { enquiryScopeSql } from './access'

/** The longest search a screen may send. */
export const MAX_ENQUIRY_SEARCH = 200

export const DEFAULT_ENQUIRY_SORT: EnquirySort = { by: 'updated', dir: 'desc' }

/** A status in the order an enquiry goes through them. */
const STATUS_SQL = `CASE e.status ${ENQUIRY_STATUSES.map((s, i) => `WHEN '${s}' THEN ${i}`).join(' ')} END`

/** What each column is put in order by. One that is nobody's comes after those that are somebody's, whichever way the column runs. */
const ORDER_BY: Record<EnquirySortKey, (dir: 'ASC' | 'DESC') => string> = {
  name: (dir) => `e.name COLLATE NOCASE ${dir}`,
  status: (dir) => `${STATUS_SQL} ${dir}`,
  source: (dir) => `e.source ${dir}`,
  owner: (dir) => `u.name IS NULL, u.name COLLATE NOCASE ${dir}`,
  updated: (dir) => `e.updated_at ${dir}`
}

type ListRow = Pick<EnquiriesRow, 'id' | 'name' | 'contact_name' | 'type' | 'source' | 'wants' | 'status' | 'owner_id' | 'erase_on' | 'updated_at'> & { owner_name: string | null }

interface Condition {
  sql: string
  params: unknown[]
}

/** Which statuses were asked for: the open ones where nothing was. */
function statusesAsked(value: unknown): readonly EnquiryStatus[] {
  const asked = optionalOneOf(value, ['open', 'all', ...ENQUIRY_STATUSES] as const, 'status', 'The status') ?? 'open'
  if (asked === 'open') return OPEN_ENQUIRY_STATUSES
  return asked === 'all' ? ENQUIRY_STATUSES : [asked]
}

function sortOf(value: unknown): EnquirySort {
  if (value === undefined || value === null) return DEFAULT_ENQUIRY_SORT
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Choose the column to sort by from the list.', 'sort')
  const asked = value as Record<string, unknown>
  const by = optionalOneOf(asked.by, ENQUIRY_SORT_KEYS, 'sort', 'The column to sort by') ?? DEFAULT_ENQUIRY_SORT.by
  const dir = optionalOneOf(asked.dir, ['asc', 'desc'] as const, 'sort', 'The direction to sort in') ?? (by === 'updated' ? 'desc' : 'asc')
  return { by, dir }
}

/** One page of the enquiries this person may see that match what the screen asked. */
export function listEnquiries(db: Db, actor: Actor, req: unknown): EnquiryPage {
  const body = req === undefined || req === null ? {} : record(req)
  const statuses = statusesAsked(body.status)
  const source = optionalOneOf(body.source, ENQUIRY_SOURCES, 'source', 'Where it came from')
  const owner = body.owner === undefined || body.owner === null ? null : body.owner === 'none' ? 'none' : requiredId(body.owner, 'owner', 'The owner')
  const text = optionalText(body.text, 'text', 'The search', { max: MAX_ENQUIRY_SEARCH }) ?? ''
  const askedPage = optionalInteger(body.page, 'page', 'The page', { min: 1 }) ?? 1
  const sort = sortOf(body.sort)

  const scope = enquiryScopeSql(actor, 'e')
  const where: Condition[] = [scope]
  if (statuses.length < ENQUIRY_STATUSES.length) where.push({ sql: 'e.status IN (SELECT value FROM json_each(?))', params: [JSON.stringify(statuses)] })
  if (source !== null) where.push({ sql: 'e.source = ?', params: [source] })
  if (owner === 'none') where.push({ sql: 'e.owner_id IS NULL', params: [] })
  else if (owner !== null) where.push({ sql: 'e.owner_id = ?', params: [owner] })
  const words = wordsMatchSql(['e.name', 'e.contact_name', 'e.email', 'e.phone', 'e.company_number', 'e.source_detail', 'e.wants'], text)
  if (words.params.length) where.push(words)

  const condition = where.map((c) => c.sql).join(' AND ')
  const params = where.flatMap((c) => c.params)
  const total = db.prepare(`SELECT count(*) FROM enquiries e WHERE ${condition}`).pluck().get(...params) as number
  const pages = Math.max(1, Math.ceil(total / ENQUIRY_PAGE_SIZE))
  const page = Math.min(askedPage, pages)
  const found = db
    .prepare(
      `SELECT e.id, e.name, e.contact_name, e.type, e.source, e.wants, e.status, e.owner_id, e.erase_on, e.updated_at, u.name AS owner_name
         FROM enquiries e LEFT JOIN users u ON u.id = e.owner_id
        WHERE ${condition}
        ORDER BY ${ORDER_BY[sort.by](sort.dir === 'desc' ? 'DESC' : 'ASC')}, e.name COLLATE NOCASE, e.id
        LIMIT ? OFFSET ?`
    )
    .all(...params, ENQUIRY_PAGE_SIZE, (page - 1) * ENQUIRY_PAGE_SIZE) as ListRow[]

  const counts = Object.fromEntries(ENQUIRY_STATUSES.map((s) => [s, 0])) as Record<EnquiryStatus, number>
  for (const row of db.prepare(`SELECT e.status, count(*) AS n FROM enquiries e WHERE ${scope.sql} GROUP BY e.status`).all(...scope.params) as Array<{ status: EnquiryStatus; n: number }>) counts[row.status] = row.n

  return { rows: found.map(itemOf), total, page, pageSize: ENQUIRY_PAGE_SIZE, pages, sort, counts }
}

function itemOf(row: ListRow): EnquiryListItem {
  return {
    id: row.id,
    name: row.name,
    contactName: row.contact_name,
    type: row.type as ClientType | null,
    source: row.source as EnquirySource,
    wants: row.wants,
    status: row.status as EnquiryStatus,
    // The join gives a name exactly when somebody owns it.
    owner: row.owner_name === null ? null : { id: Number(row.owner_id), name: row.owner_name },
    eraseOn: row.erase_on,
    updatedAt: row.updated_at
  }
}
