/**
 * The practice's tags for files, and which file carries which (block 11B;
 * 08 §5.3; docs/05_Schema.md §6.7.7 and §6.7.8). Owned by the files domain:
 * the one module that writes `file_tags` and `client_file_tags`.
 *
 * Tags live in the database and never in a file's name or its folder. So
 * putting a tag on a file, taking it off or removing it from the list never
 * touches a file, and a file renamed or moved outside the app keeps its tags
 * with its record. A file carries any number of tags, and it makes no
 * difference whether it is present, missing or sealed.
 *
 * The list is one list for the whole practice. A tag has a name, one of six
 * colours and, where a person wants one, a tag it sits under, three levels
 * deep at most. Category, Tax year and Source, with the tags under them, are
 * ready-made (migration 1302_file_tags): each keeps its name and its place
 * and is never removed, and only its colour changes. The three themselves
 * are headings for the tags under them and are never put on a file. Straight
 * under Tax year go the tax years alone, each made the first time it is used
 * (taxYearTag()), so nothing there is ever anything but a year.
 *
 * What a single row can hold, the table holds (tests/main/files/
 * tag-tables.test.ts). What needs other rows is held here: under one parent
 * a name is held once however its letters are written (the table's index
 * folds A to Z; foldName() folds the rest, and takes a letter and its accent
 * as the same letter however they were typed); a tag never goes under itself
 * or under a tag of its own; and nothing goes deeper than three levels.
 *
 * Every change is audited, and none names a path: a tag added or changed
 * (`files.tag.save`), a tag removed (`files.tag.remove`), and tags put on or
 * taken off files (`files.tags.set`), once for each client whose files
 * changed, so that each client's history shows its own. A request that
 * changes nothing writes nothing. The one tag the app puts on by itself says
 * how a file came (tagBySource()): the entry for the file's own adding says so
 * too, and is its entry.
 */
import type { FileTag, FileTagRemoved, FileTagSummary } from '@shared/contracts/files'
import { FILE_TAG_COLOURS, isTaxYearLabel, type FileTagColour, type FileTagKind } from '@shared/domain/files'
import type { Actor } from '@shared/domain/roles'
import { recordChange } from '../access/audit'
import { clientScopeSql, requireRole, seesAllClients } from '../access/policy'
import type { Db } from '../db/connection'
import type { FileTagsRow } from '../db/schema.generated'
import { nowIso } from '../db/sql'
import { conflict, invalid, notFound } from '../ipc/errors'
import { optionalOneOf, record, requiredId } from '../ipc/input'
import { foldName } from './names'

/** A tag's name is at most this many characters, counted as SQLite counts them for the table's CHECK. */
export const MAX_TAG_NAME = 60
/** A tag, the tag it sits under, and the tag that one sits under: no deeper. */
export const MAX_TAG_LEVELS = 3
/** The most files whose tags one request changes. */
export const MAX_FILES_TAGGED = 500

/** A tag as the rules read it: what it is and where it sits, with its colour and its kind as the shared lists name them. */
type TagRow = Pick<FileTagsRow, 'id' | 'name' | 'parent_id'> & { colour: FileTagColour; kind: FileTagKind }

/** The whole list, which is short, with what the rules need to know about its shape. */
interface TagList {
  byId: ReadonlyMap<number, TagRow>
  under(parentId: number | null): TagRow[]
  /** 1 for a tag at the top of the list. */
  level(tag: TagRow): number
  /** 1 for a tag with nothing under it. */
  height(tag: TagRow): number
  /** 'Tax year / 2025-26'. */
  path(tag: TagRow): string
  /** True when `tag` is `other` or sits somewhere under it. */
  within(tag: TagRow, other: TagRow): boolean
}

function readList(db: Db): TagList {
  const rows = db.prepare('SELECT id, name, colour, parent_id, kind FROM file_tags ORDER BY id').all() as TagRow[]
  const byId = new Map(rows.map((row) => [row.id, row]))
  const under = (parentId: number | null): TagRow[] => rows.filter((row) => row.parent_id === parentId)
  /** The tag and the tags above it, nearest first. It stops where a tag has been seen, so rows that led round in a ring could not hold it for ever. */
  const upFrom = (tag: TagRow): TagRow[] => {
    const line: TagRow[] = []
    for (let at: TagRow | undefined = tag; at && !line.includes(at); at = at.parent_id === null ? undefined : byId.get(at.parent_id)) line.push(at)
    return line
  }
  const height = (tag: TagRow, seen: ReadonlySet<number> = new Set()): number =>
    1 + Math.max(0, ...under(tag.id).filter((child) => !seen.has(child.id)).map((child) => height(child, new Set([...seen, tag.id]))))
  return {
    byId,
    under,
    level: (tag) => upFrom(tag).length,
    height: (tag) => height(tag),
    path: (tag) => upFrom(tag).reverse().map((t) => t.name).join(' / '),
    within: (tag, other) => upFrom(tag).includes(other)
  }
}

const isHeading = (tag: Pick<TagRow, 'kind' | 'parent_id'>): boolean => tag.kind !== 'custom' && tag.parent_id === null
const summaryOf = (tag: TagRow): FileTagSummary => ({ id: tag.id, name: tag.name, colour: tag.colour, kind: tag.kind, parentId: tag.parent_id })
const counted = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

// ── The list ────────────────────────────────────────────────────────────────

const byName = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' })

/**
 * Tags under one parent, as they are shown: the ready-made first, as the app
 * made them, the tax years newest first; then the practice's own, by name as
 * a person reads it (Box 2 before Box 10), the older first where two names
 * differ only by an accent.
 */
function inOrder(a: FileTag, b: FileTag): number {
  const own = Number(a.kind === 'custom') - Number(b.kind === 'custom')
  if (own !== 0) return own
  if (a.kind === 'custom') return byName.compare(a.name, b.name) || a.id - b.id
  // Two ready-made tax years under one parent are years under Tax year, and no two share a name.
  if (a.kind === 'tax_year' && b.kind === 'tax_year') return byName.compare(b.name, a.name)
  return a.id - b.id
}

/** How many files carry each tag, among the files of the clients the person may see. */
function filesCarrying(db: Db, actor: Actor): Map<number, number> {
  let rows: Array<{ id: number; files: number }>
  if (seesAllClients(actor)) {
    rows = db.prepare('SELECT tag_id AS id, count(*) AS files FROM client_file_tags GROUP BY tag_id').all() as typeof rows
  } else {
    const theirs = clientScopeSql(actor, 'c')
    rows = db
      .prepare(
        `SELECT l.tag_id AS id, count(*) AS files
           FROM client_file_tags l
           JOIN client_files f ON f.id = l.file_id
           JOIN file_folders d ON d.id = f.folder_id
           JOIN clients c ON c.id = d.client_id
          WHERE ${theirs.sql}
          GROUP BY l.tag_id`
      )
      .all(...theirs.params) as typeof rows
  }
  return new Map(rows.map((row) => [row.id, row.files]))
}

/**
 * The practice's tags as a tree, each with how many files carry it. The list
 * is the same for everyone; the counts are of the files the person may see,
 * so a member of staff is never told how many of another's clients' files
 * carry a tag.
 */
export function listTags(db: Db, actor: Actor): FileTag[] {
  const list = readList(db)
  const files = filesCarrying(db, actor)
  const nodes = new Map<number, FileTag>()
  for (const tag of list.byId.values()) nodes.set(tag.id, { ...summaryOf(tag), heading: isHeading(tag), files: files.get(tag.id) ?? 0, children: [] })
  const top: FileTag[] = []
  // A parent is always there: the table's key holds it.
  for (const node of nodes.values()) (node.parentId === null ? top : (nodes.get(node.parentId) as FileTag).children).push(node)
  for (const node of nodes.values()) node.children.sort(inOrder)
  return top.sort(inOrder)
}

// ── Adding and changing a tag ───────────────────────────────────────────────

/** A character that only tells a screen how to lay text out, and shows nothing itself. */
const UNSEEN = /\p{Cf}/gu

/**
 * A tag's name as it is kept: its letters put together the usual way (NFC),
 * each run of spaces of any kind made one space, none at either end. Refused
 * when nothing of it would show, when it holds a character that can't be
 * kept, or when it is over 60 characters.
 */
function tagName(value: unknown): string {
  if (value === undefined || value === null) throw invalid('Give the tag a name.', 'name')
  if (typeof value !== 'string') throw invalid('A tag’s name must be text.', 'name')
  const name = value.normalize('NFC').replace(/\s+/gu, ' ').trim()
  if (name.replace(UNSEEN, '').trim() === '') throw invalid('Give the tag a name.', 'name')
  // A control character, or half of a character that takes two: nothing a person types.
  if (/[\p{Cc}\p{Cs}]/u.test(name)) throw invalid('A tag’s name holds a character that can’t be kept. Type the name again.', 'name')
  if (Array.from(name).length > MAX_TAG_NAME) throw invalid(`A tag’s name can be at most ${MAX_TAG_NAME} characters.`, 'name')
  return name
}

/** The tag a request names to go under, or null for the top of the list. */
function parentOf(list: TagList, value: unknown): TagRow | null {
  if (value === null) return null
  const parent = list.byId.get(requiredId(value, 'parentId', 'The tag to put it under'))
  if (!parent) throw invalid('The tag to put it under is no longer in the list.', 'parentId')
  return parent
}

/** Refuses a name another tag under the same parent already has, however its letters are written. */
function requireFreeName(list: TagList, name: string, parent: TagRow | null, self: TagRow | null): void {
  const taken = list.under(parent?.id ?? null).find((other) => other !== self && foldName(other.name) === foldName(name))
  if (taken) throw conflict(`There is already a tag called ${taken.name} ${parent ? `under ${list.path(parent)}` : 'at the top of the list'}.`, 'name')
}

/** Refuses a place that would take a tag, or a tag under it, below the third level; and the place straight under Tax year, which is the years' own. */
function requireRoom(list: TagList, parent: TagRow | null, height: number): void {
  if (parent && parent.kind === 'tax_year' && isHeading(parent)) throw invalid('Only tax years go under Tax year, and a year is added the first time it is chosen for a file.', 'parentId')
  if ((parent ? list.level(parent) : 0) + height > MAX_TAG_LEVELS) throw invalid('Tags go three levels deep at most, and that would make a fourth.', 'parentId')
}

const has = (body: Record<string, unknown>, field: string): boolean => body[field] !== undefined

/**
 * Adds a tag (no `id`) or changes one: its name, its colour, the tag it sits
 * under. What a request leaves out stays as it is. A ready-made tag keeps its
 * name and its place: only its colour changes. Anyone signed in may.
 */
export function saveTag(db: Db, actor: Actor, req: unknown, now: Date = new Date()): FileTagSummary {
  const body = record(req)
  const colour = optionalOneOf(body.colour, FILE_TAG_COLOURS, 'colour', 'The colour')
  const at = nowIso(now)
  return db.transaction((): FileTagSummary => {
    const list = readList(db)
    if (!has(body, 'id') || body.id === null) {
      const name = tagName(body.name)
      const parent = has(body, 'parentId') ? parentOf(list, body.parentId) : null
      requireRoom(list, parent, 1)
      requireFreeName(list, name, parent, null)
      const row: TagRow = { id: 0, name, colour: colour ?? 'neutral', parent_id: parent?.id ?? null, kind: 'custom' }
      row.id = Number(
        db.prepare("INSERT INTO file_tags (name, colour, parent_id, kind, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, 'custom', ?, ?, ?, ?)").run(name, row.colour, row.parent_id, at, at, actor.id, actor.id)
          .lastInsertRowid
      )
      const path = parent ? `${list.path(parent)} / ${name}` : name
      recordChange(db, actor, { action: 'files.tag.save', entity: 'file_tag', entityId: row.id, summary: `Added the file tag ${path}`, after: { name, colour: row.colour, under: parent ? list.path(parent) : null } }, now)
      return summaryOf(row)
    }

    const tag = list.byId.get(requiredId(body.id, 'id', 'The tag'))
    if (!tag) throw notFound('That tag is no longer in the list.')
    const name = has(body, 'name') ? tagName(body.name) : tag.name
    const parent = has(body, 'parentId') ? parentOf(list, body.parentId) : tag.parent_id === null ? null : (list.byId.get(tag.parent_id) as TagRow)
    const moved = (parent?.id ?? null) !== tag.parent_id
    if (tag.kind !== 'custom' && (name !== tag.name || moved)) {
      throw conflict(`${list.path(tag)} is a ready-made tag, so it keeps its name and its place. Its colour can be changed.`)
    }
    if (moved) {
      if (parent && list.within(parent, tag)) throw invalid('A tag can’t go under itself or under one of its own tags.', 'parentId')
      requireRoom(list, parent, list.height(tag))
    }
    if (moved || name !== tag.name) requireFreeName(list, name, parent, tag)
    const next: TagRow = { ...tag, name, colour: colour ?? tag.colour, parent_id: parent?.id ?? null }
    if (next.name === tag.name && next.colour === tag.colour && !moved) return summaryOf(tag)
    db.prepare('UPDATE file_tags SET name = ?, colour = ?, parent_id = ?, updated_at = ?, updated_by = ? WHERE id = ?').run(next.name, next.colour, next.parent_id, at, actor.id, tag.id)
    const above = (row: TagRow): string | null => (row.parent_id === null ? null : list.path(list.byId.get(row.parent_id) as TagRow))
    recordChange(
      db,
      actor,
      {
        action: 'files.tag.save',
        entity: 'file_tag',
        entityId: tag.id,
        summary: `Changed the file tag ${list.path(tag)}`,
        before: { name: tag.name, colour: tag.colour, under: above(tag) },
        after: { name: next.name, colour: next.colour, under: above(next) }
      },
      now
    )
    return summaryOf(next)
  })()
}

// ── Tax years ───────────────────────────────────────────────────────────────

/**
 * The tag of a tax year ('2025-26') under Tax year, made the first time the
 * year is used and the same tag ever after (08 §5.3). It is ready-made from
 * then on: it keeps its name and its place. A new year starts in the colour
 * Tax year has at the time. A label that isn't a tax year is refused.
 */
export function taxYearTag(db: Db, actor: Actor, label: unknown, now: Date = new Date()): FileTagSummary {
  if (!isTaxYearLabel(label)) throw invalid('A tax year is written like 2025-26.', 'taxYears')
  const at = nowIso(now)
  return db.transaction((): FileTagSummary => {
    const list = readList(db)
    // Found by its kind, never by its name: the table holds one tag of the kind with nothing above it, and nothing in the app removes it.
    const heading = [...list.byId.values()].find((tag) => tag.kind === 'tax_year' && isHeading(tag))
    if (!heading) throw new Error('The list of tags has no Tax year to put a year under.')
    const there = list.under(heading.id).find((tag) => tag.name === label)
    if (there) return summaryOf(there)
    const row: TagRow = { id: 0, name: label, colour: heading.colour, parent_id: heading.id, kind: 'tax_year' }
    row.id = Number(
      db.prepare("INSERT INTO file_tags (name, colour, parent_id, kind, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, 'tax_year', ?, ?, ?, ?)").run(label, row.colour, heading.id, at, at, actor.id, actor.id)
        .lastInsertRowid
    )
    const under = list.path(heading)
    recordChange(db, actor, { action: 'files.tag.save', entity: 'file_tag', entityId: row.id, summary: `Added the file tag ${under} / ${label}`, after: { name: label, colour: row.colour, under } }, now)
    return summaryOf(row)
  })()
}

// ── Removing a tag ──────────────────────────────────────────────────────────

/**
 * Removes one of the practice's own tags from the list, and with it the tag
 * from every file that carried it. No file is touched. A manager or a
 * partner may; a ready-made tag and a tag with tags under it stay.
 */
export function removeTag(db: Db, actor: Actor, req: unknown, now: Date = new Date()): FileTagRemoved {
  requireRole(actor, 'manager', 'remove a tag from the practice’s list')
  const id = requiredId(record(req).id, 'id', 'The tag')
  return db.transaction((): FileTagRemoved => {
    const list = readList(db)
    const tag = list.byId.get(id)
    if (!tag) throw notFound('That tag is no longer in the list.')
    const path = list.path(tag)
    if (tag.kind !== 'custom') throw conflict(`${path} is a ready-made tag, so it stays in the list.`)
    const under = list.under(tag.id).length
    if (under > 0) throw conflict(`${path} has ${counted(under, 'tag')} under it. Move or remove ${under === 1 ? 'that one' : 'those'} first.`)
    // Counted over every client's files: what the removal takes the tag off, whoever asks.
    const files = Number(db.prepare('SELECT count(*) FROM client_file_tags WHERE tag_id = ?').pluck().get(id))
    db.prepare('DELETE FROM file_tags WHERE id = ?').run(id)
    const above = tag.parent_id === null ? null : list.path(list.byId.get(tag.parent_id) as TagRow)
    recordChange(
      db,
      actor,
      { action: 'files.tag.remove', entity: 'file_tag', entityId: id, summary: `Removed the file tag ${path}${files > 0 ? ` from ${counted(files, 'file')}` : ''}`, before: { name: tag.name, colour: tag.colour, under: above, files } },
      now
    )
    return { removed: true, files }
  })()
}

// ── Tags on files ───────────────────────────────────────────────────────────

/**
 * Puts on a client's file, or on every file of a folder that has just become
 * a client's, the ready-made tag for how it came: Source / Email, or Source /
 * WhatsApp. A file that came another way takes none. Run inside the change
 * that records the file or gives the folder to the client.
 */
export function tagBySource(db: Db, files: { id: number } | { folderId: number }, now: Date): void {
  const [which, value] = 'id' in files ? ['f.id', files.id] : ['f.folder_id', files.folderId]
  db.prepare(
    `INSERT INTO client_file_tags (file_id, tag_id, created_at, created_by)
     SELECT f.id, t.id, ?, f.added_by
       FROM client_files f
       JOIN file_tags t ON t.kind = 'source' AND t.parent_id IS NOT NULL AND t.name = CASE f.source WHEN 'email' THEN 'Email' WHEN 'whatsapp' THEN 'WhatsApp' END
      WHERE ${which} = ?
     ON CONFLICT DO NOTHING`
  ).run(nowIso(now), value)
}

/** What a change of tags did: how many files it was asked of, and how many tags were put on and taken off (a tag already there, or not there, counts for nothing). */
export interface TagsSet {
  files: number
  put: number
  takenOff: number
}

const idList = (values: readonly number[], what: string): number[] => {
  for (const value of values) if (!Number.isSafeInteger(value) || value < 1) throw invalid(`${what} isn’t one the app knows.`)
  return [...new Set(values)]
}

/**
 * Puts tags on files and takes tags off them, in one go: every file ends
 * with each tag of `add` and without each tag of `remove`. It is the same
 * for a file that is present, missing or sealed. All of it is done or none
 * of it: an unknown file or tag refuses the whole request. The caller has
 * already checked that the person may see each file's client (P11.42).
 */
export function setTags(db: Db, actor: Actor, fileIds: readonly number[], add: readonly number[], remove: readonly number[], now: Date = new Date()): TagsSet {
  const files = idList(fileIds, 'One of those files')
  const adding = idList(add, 'One of those tags')
  const removing = idList(remove, 'One of those tags')
  if (files.length === 0) throw invalid('Choose at least one file.')
  if (files.length > MAX_FILES_TAGGED) throw invalid(`Tags can be changed on ${MAX_FILES_TAGGED} files at a time at most.`)
  if (adding.length + removing.length === 0) throw invalid('Choose at least one tag to put on or take off.')
  if (adding.some((id) => removing.includes(id))) throw invalid('A tag can’t be put on and taken off in the same go.')
  const at = nowIso(now)
  return db.transaction((): TagsSet => {
    const list = readList(db)
    const tagOf = (id: number): TagRow => {
      const tag = list.byId.get(id)
      if (!tag) throw notFound('One of those tags is no longer in the list.')
      return tag
    }
    const toPut = adding.map(tagOf)
    const toTake = removing.map(tagOf)
    const heading = toPut.find(isHeading)
    if (heading) throw invalid(`${heading.name} is a heading for the tags under it. Choose one of those.`)

    const known = db.prepare('SELECT f.id, f.file_name AS name, d.client_id AS clientId FROM client_files f JOIN file_folders d ON d.id = f.folder_id WHERE f.id = ?')
    const carries = db.prepare('SELECT 1 FROM client_file_tags WHERE file_id = ? AND tag_id = ?').pluck()
    const put = db.prepare('INSERT INTO client_file_tags (file_id, tag_id, created_at, created_by) VALUES (?, ?, ?, ?)')
    const take = db.prepare('DELETE FROM client_file_tags WHERE file_id = ? AND tag_id = ?')
    /** For each client (null: a folder that is no client's), what changed on its files. */
    const byClient = new Map<number | null, { files: Array<{ id: number; name: string }>; put: Set<TagRow>; takenOff: Set<TagRow>; linksPut: number; linksTaken: number }>()
    const done: TagsSet = { files: files.length, put: 0, takenOff: 0 }
    for (const fileId of files) {
      const file = known.get(fileId) as { id: number; name: string; clientId: number | null } | undefined
      if (!file) throw notFound('One of those files is no longer in the list.')
      let changed = false
      const entry = byClient.get(file.clientId) ?? { files: [], put: new Set<TagRow>(), takenOff: new Set<TagRow>(), linksPut: 0, linksTaken: 0 }
      for (const tag of toPut) {
        if (carries.get(fileId, tag.id) !== undefined) continue
        put.run(fileId, tag.id, at, actor.id)
        entry.put.add(tag)
        entry.linksPut += 1
        changed = true
      }
      for (const tag of toTake) {
        if (take.run(fileId, tag.id).changes === 0) continue
        entry.takenOff.add(tag)
        entry.linksTaken += 1
        changed = true
      }
      if (!changed) continue
      entry.files.push({ id: file.id, name: file.name })
      byClient.set(file.clientId, entry)
    }
    for (const [clientId, entry] of byClient) {
      done.put += entry.linksPut
      done.takenOff += entry.linksTaken
      const one = entry.files.length === 1 ? entry.files[0] : null
      recordChange(
        db,
        actor,
        {
          action: 'files.tags.set',
          entity: 'client_file',
          entityId: one?.id ?? null,
          clientId,
          summary: `Changed the tags on ${one ? one.name : counted(entry.files.length, 'file')}`,
          after: {
            files: entry.files.length,
            put: [...entry.put].map((tag) => list.path(tag)),
            takenOff: [...entry.takenOff].map((tag) => list.path(tag)),
            tagsPut: entry.linksPut,
            tagsTakenOff: entry.linksTaken
          }
        },
        now
      )
    }
    return done
  })()
}
