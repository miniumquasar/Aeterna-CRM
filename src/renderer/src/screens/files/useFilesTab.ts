/**
 * The Files list across clients: state and actions for FilesTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). The list is
 * the Clients screen's second tab (02_AppFlow §11.4), shown only while the
 * `clientFolders` switch is on. Owned by the files domain (block 11B, 08
 * §5.3).
 *
 * The channels:
 *  - `files.search`: one page of fifty of the files, among the clients the
 *    person may see, that match the search and the filters, in the order
 *    asked for, with how many match. The search is sent 300 milliseconds
 *    after the last key; a filter, the order and the page at once. The page
 *    shown stays while the next is read.
 *  - `fileTags.list`: the practice's tags, to draw each file's by name and
 *    to offer them as a filter (one tag at a time; a tag with tags under it
 *    finds their files too).
 *  - `fileLocation.get`: where the client folders stand on this PC, for the
 *    notice above the list. The list is drawn whatever it says: it comes
 *    from the index.
 *  - `files.open` and `files.show`, through useFileOpening().
 *
 * It also holds the ticked files, each as it was last seen, so they stay
 * ticked from page to page and through a new search, and which dialog is
 * open on them: the tag picker or the seal dialog (the container draws it).
 * The list is kept live (useLiveFiles()): any change to any client's files
 * reads it again.
 *
 * The search, the filters, the order, the page and the ticks live in a store
 * here, so coming back from a client's record finds the list as it was.
 * A screen never sends a path: every call names a file by its record.
 *
 *   const t = useFilesTab()
 *   <FilesTabView {...t} dialog={…the tag picker or the seal dialog while open…} />
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { keepPreviousData, useQueryClient } from '@tanstack/react-query'
import { create } from 'zustand'
import { FILE_SEARCH_SORT_KEYS, type FileSearchQuery, type FileSearchSort, type FileSearchSortKey, type FileTag, type FileTagSummary, type FoundFile } from '@shared/contracts/files'
import type { CivilDate } from '@shared/domain/dates'
import { CLIENT_FILE_STATE_LABELS, CLIENT_FILE_STATES, FILE_KIND_LABELS, FILE_KINDS, type ClientFileState, type FileKind } from '@shared/domain/files'
import { roleAtLeast } from '@shared/domain/roles'
import type { RowKey, SelectOption, SortState } from '@renderer/components/ui'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { tagsById, type FileRow, type FilesNotice } from './useClientFilesTab'
import { useFileOpening } from './useFileOpening'
import { useLiveFiles } from './useLiveFiles'

/** How long after the last key the search is sent (milliseconds). */
export const SEARCH_AFTER_MS = 300

/** A file of the list: as the search found it, with its tags by name. It is a row the tag picker and the seal dialog take as they take a client's. */
export type FoundRow = FoundFile & Pick<FileRow, 'tagList' | 'sameContent'>

/** Where the list was left. */
interface FilesListState {
  search: string
  tagId: number | null
  kind: FileKind | null
  state: ClientFileState | null
  from: CivilDate | null
  to: CivilDate | null
  /** Null: by name, A to Z. */
  sort: FileSearchSort | null
  page: number
  /** The ticked files, each as it was last seen on a page. */
  ticked: ReadonlyMap<number, FoundRow>
  set(patch: Partial<Omit<FilesListState, 'set' | 'reset'>>): void
  reset(): void
}

const START = { search: '', tagId: null, kind: null, state: null, from: null, to: null, sort: null, page: 1 }

/** The list as it was left, kept while the app is open (tests put it back with `reset()`). */
export const useFilesList = create<FilesListState>((set) => ({
  ...START,
  ticked: new Map(),
  set: (patch) => set(patch),
  reset: () => set({ ...START, ticked: new Map() })
}))

/** Which rows the page shows, and where it is among the pages. */
export interface FilesPagination {
  /** The first and last row shown, counting from 1. */
  from: number
  to: number
  page: number
  pages: number
}

export interface FilesTabState {
  /** What stands between this PC and the client folders; null when nothing does, and while that is being read. */
  notice: FilesNotice | null
  openSettings: () => void
  tryAgain: () => void
  trying: boolean

  search: string
  setSearch: (text: string) => void
  /** What was searched for, as it was sent. */
  query: string
  tagId: number | null
  setTag: (id: number | null) => void
  /** The practice's tags, each by its path ("Category › Accounts"). */
  tagOptions: Array<SelectOption<string>>
  kind: FileKind | null
  setKind: (kind: FileKind | null) => void
  kindOptions: Array<SelectOption<FileKind>>
  fileState: ClientFileState | null
  setFileState: (state: ClientFileState | null) => void
  stateOptions: Array<SelectOption<ClientFileState>>
  from: CivilDate | null
  setFrom: (day: CivilDate | null) => void
  to: CivilDate | null
  setTo: (day: CivilDate | null) => void
  /** Said under the two days when the first is after the last; nothing is searched for until it is put right. */
  daysProblem: string | null
  /** True while a search or a filter narrows the list. */
  narrowed: boolean
  clear: () => void

  rows: FoundRow[]
  /** How many files match, on every page. */
  total: number
  /** True while the first page is being read. */
  loading: boolean
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  pagination: FilesPagination | null
  previousPage: () => void
  nextPage: () => void
  /** The order shown in the headings; the rows come in it from the main process. */
  tableSort: SortState
  onSort: (next: SortState | null) => void
  /** A row's place in the order the main process made, so the table keeps it. */
  orderValue: (row: FoundRow) => number

  openFile: (file: FoundRow) => void
  showInFolder: (file: FoundRow) => void
  /** Goes to the Files tab of the file's client. */
  openClient: (file: FoundRow) => void

  ticked: ReadonlySet<RowKey>
  setTicked: (keys: ReadonlySet<RowKey>) => void
  tickedFiles: FoundRow[]
  untickAll: () => void
  /** The files the tag picker is open on; null while it is closed. */
  tagging: FoundRow[] | null
  tag: (files: readonly FoundRow[]) => void
  closeTagging: () => void
  /** The files the seal dialog is open on; null while it is closed. */
  sealing: FoundRow[] | null
  seal: (files: readonly FoundRow[]) => void
  closeSealing: () => void
}

const SORTABLE: readonly string[] = FILE_SEARCH_SORT_KEYS
const BY_NAME: SortState = { columnId: 'name', direction: 'asc' }

/** The practice's tags as choices, each by its path, in the list's order; a heading (Category, Tax year, Source) is a choice too, and finds every file tagged under it. */
function tagChoices(tree: readonly FileTag[], above = ''): Array<SelectOption<string>> {
  return tree.flatMap((tag) => {
    const path = above ? `${above} › ${tag.name}` : tag.name
    return [{ value: String(tag.id), label: path }, ...tagChoices(tag.children, path)]
  })
}

export function useFilesTab(): FilesTabState {
  const role = useActor()?.role
  const list = useFilesList()
  const { search, tagId, kind, state, from, to, sort, page, ticked } = list
  const patch = list.set
  const [taggingIds, setTaggingIds] = useState<readonly number[] | null>(null)
  const [sealing, setSealing] = useState<FoundRow[] | null>(null)
  const opening = useFileOpening()

  const query = useDebounced(search.trim(), SEARCH_AFTER_MS)
  const daysProblem = from !== null && to !== null && from > to ? 'The first day is after the last day.' : null
  const request: FileSearchQuery = {
    ...(query ? { text: query } : {}),
    ...(tagId !== null ? { tagIds: [tagId] } : {}),
    ...(kind ? { kinds: [kind] } : {}),
    ...(state ? { states: [state] } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    ...(sort ? { sort } : {}),
    page
  }
  const found = useApiQuery('files.search', request, { placeholderData: keepPreviousData, enabled: daysProblem === null })
  const tags = useApiQuery('fileTags.list', undefined)
  const place = useApiQuery('fileLocation.get', undefined)

  // Kept live: a change to any client's files may put a file in the list or take one out of it.
  const queryClient = useQueryClient()
  const readAgain = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: ['files.search'] })
    void queryClient.invalidateQueries({ queryKey: ['fileTags.list'] })
  }, [queryClient])
  useLiveFiles(readAgain)

  const names = useMemo(() => tagsById(tags.data ?? []), [tags.data])
  const data = found.data
  const rows = useMemo((): FoundRow[] => {
    const order = [...names.keys()]
    return (data?.rows ?? []).map((file) => ({
      ...file,
      sameContent: null,
      tagList: [...file.tags]
        .sort((a, b) => order.indexOf(a) - order.indexOf(b))
        .map((id) => names.get(id))
        .filter((tag): tag is FileTagSummary => tag !== undefined)
    }))
  }, [data, names])

  // The main process answers the last page when asked for one past it: the page kept is then the page answered.
  // While the next page is being read, what is shown is still the page before it, and says nothing about the one asked for.
  const answeredPage = found.isPlaceholderData ? undefined : data?.page
  useEffect(() => {
    if (answeredPage !== undefined && answeredPage !== page) patch({ page: answeredPage })
  }, [answeredPage, page, patch])

  // A ticked file on the page shown is kept as the page has it now, so its tags and its state are today's.
  useEffect(() => {
    if (ticked.size === 0 || !rows.some((row) => ticked.has(row.id) && ticked.get(row.id) !== row)) return
    const fresh = new Map(ticked)
    for (const row of rows) if (fresh.has(row.id)) fresh.set(row.id, row)
    patch({ ticked: fresh })
  }, [rows, ticked, patch])

  // The table keeps the order the main process sorted the rows in.
  const position = useMemo(() => new Map(rows.map((row, i) => [row.id, i])), [rows])
  const tableSort: SortState = sort ? { columnId: sort.by, direction: sort.dir } : BY_NAME
  const descending = tableSort.direction === 'desc'
  const orderValue = (row: FoundRow): number => {
    const i = position.get(row.id) ?? 0
    return descending ? -i : i
  }

  const total = data?.total ?? 0
  const pages = data?.pages ?? 1
  const pageSize = data?.pageSize ?? 0
  const first = total === 0 ? 0 : ((data?.page ?? 1) - 1) * pageSize + 1

  const manager = roleAtLeast(role, 'manager')
  const where = place.data?.state
  const notice: FilesNotice | null =
    where === 'unset'
      ? { kind: 'unset', canOpenSettings: roleAtLeast(role, 'partner') }
      : where === 'unconnected'
        ? { kind: 'unconnected', canOpenSettings: manager }
        : where === 'unreachable'
          ? { kind: 'unreachable' }
          : where === 'mismatch'
            ? { kind: 'mismatch', canOpenSettings: manager }
            : null

  /** A change to what is searched for starts again from the first page. */
  const narrow = (change: Partial<Pick<FilesListState, 'search' | 'tagId' | 'kind' | 'state' | 'from' | 'to' | 'sort'>>): void => patch({ ...change, page: 1 })
  const tickedFiles = [...ticked.values()]
  const stillTicked = taggingIds === null ? [] : tickedFiles.filter((file) => taggingIds.includes(file.id))
  const onPage = taggingIds === null ? [] : rows.filter((row) => taggingIds.includes(row.id) && !ticked.has(row.id))
  const tagging = stillTicked.length + onPage.length > 0 ? [...stillTicked, ...onPage] : null

  return {
    notice,
    openSettings: () => navigate('settings', { section: 'clientFolders' }),
    tryAgain: () => void place.refetch(),
    trying: place.isFetching,

    search,
    setSearch: (text) => narrow({ search: text }),
    query,
    tagId,
    setTag: (id) => narrow({ tagId: id }),
    tagOptions: tagChoices(tags.data ?? []),
    kind,
    setKind: (next) => narrow({ kind: next }),
    kindOptions: FILE_KINDS.map((k) => ({ value: k, label: FILE_KIND_LABELS[k] })),
    fileState: state,
    setFileState: (next) => narrow({ state: next }),
    stateOptions: CLIENT_FILE_STATES.map((s) => ({ value: s, label: CLIENT_FILE_STATE_LABELS[s] })),
    from,
    setFrom: (day) => narrow({ from: day }),
    to,
    setTo: (day) => narrow({ to: day }),
    daysProblem,
    narrowed: query !== '' || tagId !== null || kind !== null || state !== null || from !== null || to !== null,
    clear: () => patch({ ...START, sort }),

    rows,
    total,
    loading: found.isLoading,
    problem: found.isError ? { error: found.error, retry: () => void found.refetch(), retrying: found.isFetching } : null,
    pagination: data && total > 0 ? { from: first, to: first + rows.length - 1, page: data.page, pages } : null,
    previousPage: () => patch({ page: Math.max(1, page - 1) }),
    nextPage: () => patch({ page: Math.min(pages, page + 1) }),
    tableSort,
    onSort: (next) => narrow({ sort: next && SORTABLE.includes(next.columnId) ? { by: next.columnId as FileSearchSortKey, dir: next.direction } : null }),
    orderValue,

    openFile: opening.openFile,
    showInFolder: opening.showInFolder,
    openClient: (file) => navigate('clientFile', { clientId: file.client.id, tab: 'documents' }),

    ticked: new Set<RowKey>(ticked.keys()),
    setTicked: (keys) => {
      // The table says which of the rows it shows are ticked: the ticks on other pages stay as they are.
      const next = new Map(ticked)
      for (const row of rows) {
        if (keys.has(row.id)) next.set(row.id, row)
        else next.delete(row.id)
      }
      patch({ ticked: next })
    },
    tickedFiles,
    untickAll: () => patch({ ticked: new Map() }),
    tagging,
    tag: (files) => setTaggingIds(files.map((file) => file.id)),
    closeTagging: () => setTaggingIds(null),
    sealing,
    seal: (files) => setSealing(files.filter((file) => file.state === 'present')),
    closeSealing: () => setSealing(null)
  }
}
