/**
 * Every client's files, searched (block 11B; 08 §5.3). Owned by the files
 * domain.
 *
 * searchFiles() answers one page of the Files list across clients: the
 * files of the clients this person may see that match what was asked, each
 * with its client, fifty to a page, and how many match in all. A member of
 * staff's answer holds their own clients' files and no others, in the count
 * as in the rows (clientScopeSql()). A file in a folder that is no client's
 * (an enquiry's, block 11C) is not found, until that block says who may see
 * it.
 *
 * Nothing is read from a disk: the answer is the index's, so it is what the
 * last scan found, and the same whether or not this PC can reach the place.
 * Nothing is written either. The stored documents that have no record yet
 * are the caller's to give one first (reconcileSealed(), as a scan does).
 *
 * What can be asked, every part optional, and all of them holding together:
 *
 *   text      words that must all be in the file's name or its note, as the
 *             app's lists search (wordsMatchSql(): case aside, and any run
 *             of signs counting as a space)
 *   tagIds    tags the file must carry, every one. A tag that has tags
 *             under it is carried by a file that carries any of those, so
 *             "Category" finds the files tagged Accounts
 *   kinds     kinds of file by the name's ending (FILE_KINDS): a file of any
 *             one of those named
 *   from, to  the first and the last UK day the file was last changed on. A
 *             file with no such date kept (a document stored sealed) goes by
 *             the day its record was made
 *   states    in the folder, sealed, missing: a file in any one of those
 *             named
 *   clientId  one client's files only; refused for a client the person may
 *             not see
 *
 * The order is the database's: a column, up or down, then the name, then the
 * client's code, then the record, so a page is the same page each time it is
 * asked for. Names are compared case aside (NOCASE), as the database can; it
 * has no order that reads 'file 2' before 'file 10', which the client's own
 * tab has.
 */
import { extname } from 'node:path'
import {
  FILE_SEARCH_PAGE_SIZE,
  FILE_SEARCH_SORT_KEYS,
  MOST_SEARCH_TAGS,
  type FileSearchPage,
  type FileSearchSort,
  type FileSearchSortKey,
  type FoundFile
} from '@shared/contracts/files'
import { CLIENT_FILE_STATES, FILE_KIND_ENDINGS, FILE_KINDS, type ClientFileSource, type ClientFileState, type FileKind } from '@shared/domain/files'
import type { Actor } from '@shared/domain/roles'
import { assertClientAccess, clientScopeSql } from '../access/policy'
import type { Db } from '../db/connection'
import type { ClientFilesRow } from '../db/schema.generated'
import { wordsMatchSql } from '../db/sql'
import { invalid } from '../ipc/errors'
import { oneOf, optionalDate, optionalInteger, optionalOneOf, optionalText, record, requiredId } from '../ipc/input'
import { londonDayEnd, londonDayStart } from '../records/aml/audit-log'
import { opensDirectly } from '../records/comms/documents'
import { subFolderOf } from './names'

/** The longest search a screen may send. */
export const MAX_SEARCH_TEXT = 200

/**
 * The ending of a file's name, in SQL, as the lists give it (`extension`):
 * what follows the last dot, in lower case, and nothing for a name with no
 * dot or one whose only dot is its first character. `rtrim(name, the name
 * without its dots)` takes every character after the last dot off the end,
 * which leaves the name up to and with that dot.
 */
const UP_TO_LAST_DOT = "length(rtrim(f.file_name, replace(f.file_name, '.', '')))"
export const ENDING_SQL = `(CASE WHEN ${UP_TO_LAST_DOT} > 1 THEN lower(substr(f.file_name, ${UP_TO_LAST_DOT} + 1)) ELSE '' END)`

/** The folders a file lies in inside its client's folder, in SQL: '' at the top, and for a sealed file. */
const FOLDER_SQL = "(CASE WHEN f.state = 'sealed' THEN '' ELSE substr(f.rel_path, 1, max(0, length(f.rel_path) - length(f.file_name) - 1)) END)"

/** The day a file is dated by: its own modified time, or when its record was made where none was kept. */
const DATED_SQL = 'coalesce(f.modified_at, f.created_at)'

/** What each column is put in order by. A file with no modified time comes after those that have one, whichever way the column runs. */
const ORDER_BY: Record<FileSearchSortKey, (dir: 'ASC' | 'DESC') => string> = {
  name: (dir) => `f.file_name COLLATE NOCASE ${dir}`,
  client: (dir) => `c.name COLLATE NOCASE ${dir}`,
  folder: (dir) => `${FOLDER_SQL} COLLATE NOCASE ${dir}`,
  size: (dir) => `f.size_bytes ${dir}`,
  modified: (dir) => `f.modified_at IS NULL, f.modified_at ${dir}`,
  added: (dir) => `f.created_at ${dir}`
}
/** Files that tie stand by name, then by client, then by record: A to Z, whichever way the column runs. */
const THEN_BY = 'f.file_name COLLATE NOCASE, c.code COLLATE NOCASE, f.id'

export const DEFAULT_FILE_SEARCH_SORT: FileSearchSort = { by: 'name', dir: 'asc' }

const FROM = `FROM client_files f
  JOIN file_folders ff ON ff.id = f.folder_id
  JOIN clients c ON c.id = ff.client_id`

type FoundRow = Pick<ClientFilesRow, 'id' | 'rel_path' | 'file_name' | 'size_bytes' | 'modified_at' | 'missing_since' | 'note' | 'added_by' | 'document_id' | 'created_at'> & {
  // The table's CHECKs hold the two columns to the shared lists.
  state: ClientFileState
  source: ClientFileSource
  added_by_name: string | null
  client_id: number
  client_code: string
  client_name: string
}

interface Condition {
  sql: string
  params: unknown[]
}

/** A list a screen sent: nothing, or an array of at most `most` entries, each checked by `each`, and each kept once. */
function listOf<T>(value: unknown, field: string, words: string, most: number, each: (entry: unknown) => T): T[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw invalid(`Choose ${words} from the list.`, field)
  if (value.length > most) throw invalid(`Choose at most ${most} of ${words} at a time.`, field)
  return [...new Set(value.map(each))]
}

/** The tag and every tag under it, however deep. A tag the list doesn't have is itself alone, and no file carries it. */
function withThoseUnder(db: Db, tagIds: readonly number[]): number[][] {
  if (tagIds.length === 0) return []
  const under = new Map<number, number[]>()
  for (const tag of db.prepare('SELECT id, parent_id FROM file_tags WHERE parent_id IS NOT NULL').all() as Array<{ id: number; parent_id: number }>) {
    const children = under.get(tag.parent_id)
    if (children) children.push(tag.id)
    else under.set(tag.parent_id, [tag.id])
  }
  return tagIds.map((id) => {
    const line = new Set([id])
    // A tag is never under itself (the tags store's rule), and the set ends the walk if a damaged list says otherwise.
    for (const at of line) for (const child of under.get(at) ?? []) line.add(child)
    return [...line]
  })
}

/**
 * The kinds asked for, as one condition on the name's ending. Without Other,
 * the ending is one of the asked kinds'. With Other, it is none of the
 * endings of the kinds that were not asked for: what is left is the asked
 * kinds' files and every file no kind claims (every file, when every kind
 * is asked for).
 */
function kindsCondition(kinds: readonly FileKind[]): Condition | null {
  if (kinds.length === 0) return null
  const named = Object.keys(FILE_KIND_ENDINGS) as Array<Exclude<FileKind, 'other'>>
  const endingsOf = (which: (kind: FileKind) => boolean): string => JSON.stringify(named.filter(which).flatMap((kind) => FILE_KIND_ENDINGS[kind]))
  return kinds.includes('other')
    ? { sql: `${ENDING_SQL} NOT IN (SELECT value FROM json_each(?))`, params: [endingsOf((kind) => !kinds.includes(kind))] }
    : { sql: `${ENDING_SQL} IN (SELECT value FROM json_each(?))`, params: [endingsOf((kind) => kinds.includes(kind))] }
}

/** One page of the files, among the clients this person may see, that match what the screen asked. Reads the database only. */
export function searchFiles(db: Db, actor: Actor, req: unknown): FileSearchPage {
  const body = req === undefined || req === null ? {} : record(req)
  const text = optionalText(body.text, 'text', 'The search', { max: MAX_SEARCH_TEXT }) ?? ''
  const tagIds = listOf(body.tagIds, 'tagIds', 'the tags', MOST_SEARCH_TAGS, (id) => requiredId(id, 'tagIds', 'The tag'))
  const kinds = listOf(body.kinds, 'kinds', 'the kinds of file', FILE_KINDS.length, (kind) => oneOf(kind, FILE_KINDS, 'kinds', 'The kind of file'))
  const states = listOf(body.states, 'states', 'the states', CLIENT_FILE_STATES.length, (state) => oneOf(state, CLIENT_FILE_STATES, 'states', 'The state'))
  const from = optionalDate(body.from, 'from', 'The first day')
  const to = optionalDate(body.to, 'to', 'The last day')
  if (from !== null && to !== null && from > to) throw invalid('The first day is after the last day.', 'to')
  const clientId = body.clientId === undefined || body.clientId === null ? null : requiredId(body.clientId, 'clientId', 'The client')
  const askedPage = optionalInteger(body.page, 'page', 'The page', { min: 1 }) ?? 1
  const sort = sortOf(body.sort)

  if (clientId !== null) assertClientAccess(db, actor, clientId)
  const scope = clientScopeSql(actor, 'c')
  const where: Condition[] = [scope]
  if (clientId !== null) where.push({ sql: 'ff.client_id = ?', params: [clientId] })
  if (states.length > 0 && states.length < CLIENT_FILE_STATES.length) where.push({ sql: 'f.state IN (SELECT value FROM json_each(?))', params: [JSON.stringify(states)] })
  const ofKinds = kindsCondition(kinds)
  if (ofKinds) where.push(ofKinds)
  if (from !== null) where.push({ sql: `${DATED_SQL} >= ?`, params: [londonDayStart(from)] })
  if (to !== null) where.push({ sql: `${DATED_SQL} < ?`, params: [londonDayEnd(to)] })
  for (const line of withThoseUnder(db, tagIds)) {
    where.push({ sql: 'EXISTS (SELECT 1 FROM client_file_tags t WHERE t.file_id = f.id AND t.tag_id IN (SELECT value FROM json_each(?)))', params: [JSON.stringify(line)] })
  }
  const words = wordsMatchSql(['f.file_name', 'f.note'], text)
  if (words.params.length) where.push(words)

  const matching = `${FROM} WHERE ${where.map((c) => c.sql).join(' AND ')}`
  const params = where.flatMap((c) => c.params)
  const total = db.prepare(`SELECT count(*) ${matching}`).pluck().get(...params) as number
  const pages = Math.max(1, Math.ceil(total / FILE_SEARCH_PAGE_SIZE))
  const page = Math.min(askedPage, pages)

  const found = db
    .prepare(
      `SELECT f.id, f.rel_path, f.file_name, f.size_bytes, f.modified_at, f.state, f.missing_since, f.source, f.note, f.added_by, f.document_id, f.created_at,
              u.name AS added_by_name, c.id AS client_id, c.code AS client_code, c.name AS client_name
       ${FROM} LEFT JOIN users u ON u.id = f.added_by
       WHERE ${where.map((c) => c.sql).join(' AND ')}
       ORDER BY ${ORDER_BY[sort.by](sort.dir === 'desc' ? 'DESC' : 'ASC')}, ${THEN_BY}
       LIMIT ? OFFSET ?`
    )
    .all(...params, FILE_SEARCH_PAGE_SIZE, (page - 1) * FILE_SEARCH_PAGE_SIZE) as FoundRow[]

  const tags = new Map<number, number[]>()
  const links = db.prepare('SELECT file_id, tag_id FROM client_file_tags WHERE file_id IN (SELECT value FROM json_each(?)) ORDER BY file_id, tag_id').all(JSON.stringify(found.map((row) => row.id)))
  for (const link of links as Array<{ file_id: number; tag_id: number }>) {
    const carried = tags.get(link.file_id)
    if (carried) carried.push(link.tag_id)
    else tags.set(link.file_id, [link.tag_id])
  }

  const rows = found.map((row): FoundFile => {
    const sealed = row.state === 'sealed'
    return {
      id: row.id,
      fileName: row.file_name,
      extension: extname(row.file_name).replace(/^\./, '').toLowerCase(),
      // A sealed file is in the app's store, so it lies nowhere in the folder.
      subFolder: sealed ? null : subFolderOf(row.rel_path),
      folder: sealed ? '' : row.rel_path.slice(0, Math.max(0, row.rel_path.lastIndexOf('/'))),
      sizeBytes: row.size_bytes,
      modifiedAt: row.modified_at,
      state: row.state,
      missingSince: row.missing_since,
      source: row.source,
      note: row.note,
      tags: tags.get(row.id) ?? [],
      // The join gives a name exactly when a person added the file.
      addedBy: row.added_by_name === null ? null : { id: Number(row.added_by), name: row.added_by_name },
      addedAt: row.created_at,
      opensDirectly: opensDirectly(row.file_name),
      documentId: row.document_id,
      client: { id: row.client_id, code: row.client_code, name: row.client_name }
    }
  })

  return { rows, total, page, pageSize: FILE_SEARCH_PAGE_SIZE, pages, sort }
}

/** The order asked for, or by name where none was. */
function sortOf(value: unknown): FileSearchSort {
  if (value === undefined || value === null) return DEFAULT_FILE_SEARCH_SORT
  if (typeof value !== 'object' || Array.isArray(value)) throw invalid('Choose the column to sort by from the list.', 'sort')
  const asked = value as Record<string, unknown>
  const by = optionalOneOf(asked.by, FILE_SEARCH_SORT_KEYS, 'sort', 'The column to sort by') ?? DEFAULT_FILE_SEARCH_SORT.by
  const dir = optionalOneOf(asked.dir, ['asc', 'desc'] as const, 'sort', 'The direction to sort in') ?? 'asc'
  return { by, dir }
}
