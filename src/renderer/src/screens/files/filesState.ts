/**
 * The list rules of the files screens: what a search leaves, the order files
 * stand in, and the groups they are shown under (block 11B, 08 §5.4;
 * 03_UI_Spec §7.6). Pure functions over a client's files as `files.list`
 * gives them: nothing here reads the API, a store or the clock, so each rule
 * is tested on its own (tests/renderer/files/files-state.test.ts).
 *
 *   const left = filterFiles(files, typed, [], [], tags)
 *   const groups = groupFiles(sortFiles(left), 'folder', tags)
 */
import type { ClientFile } from '@shared/contracts/files'
import { MONTHS_LONG } from '@shared/domain/dates'

/** What the rules read of a file: any record that has these fields passes through them unchanged. */
export type ListedFile = Pick<ClientFile, 'id' | 'fileName' | 'extension' | 'folder' | 'state' | 'sizeBytes' | 'modifiedAt' | 'addedAt' | 'note' | 'tags'>

/** A tag as the rules need it: its name, and the tag it sits under. */
export interface ListedTag {
  name: string
  parentId: number | null
}
export type TagTable = ReadonlyMap<number, ListedTag>

/** The kinds of file a person tells apart, from the name's ending. */
export const FILE_KINDS = ['document', 'spreadsheet', 'pdf', 'picture', 'email', 'other'] as const
export type FileKind = (typeof FILE_KINDS)[number]

export const FILE_KIND_LABELS: Record<FileKind, string> = {
  document: 'Documents',
  spreadsheet: 'Spreadsheets',
  pdf: 'PDFs',
  picture: 'Pictures',
  email: 'Emails',
  other: 'Other'
}

const ENDINGS: Record<Exclude<FileKind, 'other'>, readonly string[]> = {
  document: ['doc', 'docx', 'docm', 'dot', 'dotx', 'odt', 'rtf', 'txt', 'pages'],
  spreadsheet: ['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'ods', 'numbers'],
  pdf: ['pdf'],
  picture: ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'webp'],
  email: ['eml', 'msg']
}

/** The kind of a file, from its name's ending (lower case, no dot); anything not listed is Other. */
export function fileKind(extension: string): FileKind {
  const ending = extension.toLowerCase()
  return (Object.keys(ENDINGS) as Array<Exclude<FileKind, 'other'>>).find((kind) => ENDINGS[kind].includes(ending)) ?? 'other'
}

/** Text as a search compares it: without regard to case or accents. */
export const foldText = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()

/** A tag and every tag above it, nearest first. A tag the table no longer has ends the line. */
function line(tags: TagTable, id: number): number[] {
  const out: number[] = []
  for (let at: number | null = id; at !== null && tags.has(at) && !out.includes(at); at = tags.get(at)?.parentId ?? null) out.push(at)
  return out
}

/**
 * The files a search leaves.
 *  - `text`: every word typed must be in the file's name, its note or the name of one of its tags, in any order and
 *    without regard to case or accents.
 *  - `tagIds`: the file must carry every tag chosen; a tag under a chosen tag counts for it.
 *  - `kinds`: the file must be of one of the kinds chosen.
 * Nothing typed and nothing chosen leaves every file.
 */
export function filterFiles<T extends ListedFile>(files: readonly T[], text: string, tagIds: readonly number[], kinds: readonly FileKind[], tags: TagTable): T[] {
  const words = foldText(text).split(/\s+/).filter(Boolean)
  return files.filter((file) => {
    if (kinds.length && !kinds.includes(fileKind(file.extension))) return false
    if (tagIds.length) {
      const carried = new Set(file.tags.flatMap((id) => line(tags, id)))
      if (!tagIds.every((id) => carried.has(id))) return false
    }
    if (!words.length) return true
    const searched = foldText([file.fileName, file.note ?? '', ...file.tags.map((id) => tags.get(id)?.name ?? '')].join('\n'))
    return words.every((word) => searched.includes(word))
  })
}

/** What files can be put in order by; each is the id of its column on the files screens. */
export const FILE_SORT_KEYS = ['name', 'folder', 'size', 'modified', 'added'] as const
export type FileSortKey = (typeof FILE_SORT_KEYS)[number]
export interface FileSort {
  by: FileSortKey
  direction: 'asc' | 'desc'
}

// As the table itself compares what it sorts (lib/design/glassTable.ts): numbers inside names in their own order, case and accents aside.
const collator = new Intl.Collator('en-GB', { numeric: true, sensitivity: 'base' })
const byName = (a: ListedFile, b: ListedFile): number => collator.compare(a.fileName, b.fileName) || a.id - b.id

const VALUE: Record<FileSortKey, (file: ListedFile) => string | number | null> = {
  name: (file) => file.fileName,
  folder: (file) => file.folder,
  size: (file) => file.sizeBytes,
  modified: (file) => file.modifiedAt,
  added: (file) => file.addedAt
}

/** One value against another, as the table compares them: an empty one comes after any that is there. */
function compare(a: string | number | null, b: string | number | null): number {
  const aEmpty = a === null || a === ''
  const bEmpty = b === null || b === ''
  if (aEmpty || bEmpty) return aEmpty === bEmpty ? 0 : aEmpty ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return collator.compare(String(a), String(b))
}

/**
 * Files in order. With nothing chosen, by name. By a column: by its value, files that tie on it by name; and the
 * other way round is that order read from its end, which is how the table shows a column sorted downwards
 * (lib/design/glassTable.ts). So files handed to the table in name order come out, whichever heading is pressed, as
 * this function has them.
 */
export function sortFiles<T extends ListedFile>(files: readonly T[], sort: FileSort | null = null): T[] {
  const named = [...files].sort(byName)
  if (!sort) return named
  const value = VALUE[sort.by]
  // The sort keeps files that tie in the order they came in, which is by name.
  const up = named.sort((a, b) => compare(value(a), value(b)))
  return sort.direction === 'desc' ? up.reverse() : up
}

/** What files can be gathered by. */
export const FILE_GROUPINGS = ['none', 'folder', 'tag', 'type', 'month'] as const
export type FileGrouping = (typeof FILE_GROUPINGS)[number]

export const FILE_GROUPING_LABELS: Record<FileGrouping, string> = {
  none: 'No groups',
  folder: 'By folder',
  tag: 'By tag',
  type: 'By type',
  month: 'By month'
}

/** A group of files under its heading. With no grouping there is one group and its title is empty. */
export interface FileGroup<T> {
  key: string
  title: string
  files: T[]
}

export const TOP_OF_FOLDER = 'Top of the folder'
export const SEALED_IN_APP = 'Sealed in the app'
export const NO_TAGS = 'No tags'
export const NO_DATE = 'No date'

/** A tag's name with the names above it: 'Year end pack / Signed'. */
const pathOf = (tags: TagTable, id: number): string =>
  line(tags, id)
    .reverse()
    .map((at) => tags.get(at)?.name ?? '')
    .join(' / ')

/**
 * Files under headings, each group's files in the order they came in.
 *  - folder: each folder by name, the top of the client's folder first and the files sealed in the app last.
 *  - tag: each tag in the list's order (`tags` is in it), by its place in the list; a file is under every tag it
 *    carries, and files with no tag are last.
 *  - type: Documents, Spreadsheets, PDFs, Pictures, Emails, Other, in that order.
 *  - month: the month the file was last modified, the newest first; files with no date are last.
 * A group with no file is left out.
 */
export function groupFiles<T extends ListedFile>(files: readonly T[], by: FileGrouping, tags: TagTable): Array<FileGroup<T>> {
  if (by === 'none') return files.length ? [{ key: 'all', title: '', files: [...files] }] : []
  const groups = new Map<string, FileGroup<T>>()
  const put = (key: string, title: string, file: T): void => {
    const group = groups.get(key) ?? { key, title, files: [] }
    group.files.push(file)
    groups.set(key, group)
  }
  const ordered = (rank: (group: FileGroup<T>) => string | number): Array<FileGroup<T>> =>
    [...groups.values()].sort((a, b) => {
      const [x, y] = [rank(a), rank(b)]
      return typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y))
    })

  if (by === 'folder') {
    for (const file of files) {
      if (file.state === 'sealed') put('sealed', SEALED_IN_APP, file)
      else put(`folder:${file.folder}`, file.folder || TOP_OF_FOLDER, file)
    }
    const rest = ordered((group) => group.title).filter((group) => group.key !== 'sealed' && group.key !== 'folder:')
    return [groups.get('folder:'), ...rest, groups.get('sealed')].filter((group): group is FileGroup<T> => group !== undefined)
  }
  if (by === 'tag') {
    const order = [...tags.keys()]
    for (const file of files) {
      const known = file.tags.filter((id) => tags.has(id))
      if (!known.length) put('none', NO_TAGS, file)
      for (const id of known) put(`tag:${id}`, pathOf(tags, id), file)
    }
    return ordered((group) => (group.key === 'none' ? order.length : order.indexOf(Number(group.key.slice('tag:'.length)))))
  }
  if (by === 'type') {
    for (const file of files) {
      const kind = fileKind(file.extension)
      put(kind, FILE_KIND_LABELS[kind], file)
    }
    return ordered((group) => FILE_KINDS.indexOf(group.key as FileKind))
  }
  for (const file of files) {
    // The month as the date is written (an instant in UTC): the same file is in the same month on every PC.
    const month = file.modifiedAt?.slice(0, 7) ?? ''
    if (/^\d{4}-\d{2}$/.test(month)) put(month, `${MONTHS_LONG[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`, file)
    else put('', NO_DATE, file)
  }
  // The newest month first: 'YYYY-MM' reads the same way as its date, so the largest is the latest; no date sorts last.
  return [...groups.values()].sort((a, b) => (a.key === '' ? 1 : b.key === '' ? -1 : b.key.localeCompare(a.key)))
}
