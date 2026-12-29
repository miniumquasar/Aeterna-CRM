/**
 * The client file's Files tab: state and actions for ClientFilesTabView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * files domain (block 11B, 08 §5.3; shown only while the `clientFolders`
 * switch is on).
 *
 * It holds `files.list` (what the index has for the client, and where the
 * place and the client's folder stand on this PC) and `fileTags.list` (the
 * practice's tags, to draw each file's by name), and the tab's actions:
 * adding files (useAddingFiles(): where new files go, and the ways to add
 * them), `files.open` (in its own program, where it is; a sealed file as a
 * read-only copy) and `files.show`, both through useFileOpening(),
 * `files.openFolder` and `files.makeFolder`. It also holds the file the file
 * dialog is open on (FileDialog, from its own hook).
 *
 * A screen never sends a path: every call names the client or a file by its
 * record. Every action that changes the list invalidates FILES_QUERIES.
 *
 * The list is kept live (P11.56, useLiveFiles()): it is read again when
 * the main process says this client's files changed, and when the window
 * comes back to the front.
 *
 *   const t = useClientFilesTab(clientId)
 *   if (t.state === 'ready') <ClientFilesTabView {...t} />
 */
import { useCallback, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ClientFile, FileElsewhere, FileTag, FileTagSummary, SameContent } from '@shared/contracts/files'
import { roleAtLeast } from '@shared/domain/roles'
import type { RowKey, SortState } from '@renderer/components/ui'
import { apiQueryKey, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { useConfirm } from '@renderer/stores/confirm'
import { useActor } from '@renderer/stores/session'
import { toast } from '@renderer/stores/toast'
import { FILE_GROUPING_LABELS, FILE_GROUPINGS, filterFiles, groupFiles, sortFiles, type FileGroup, type FileGrouping } from './filesState'
import { alreadyFiledInWords, FILES_QUERIES, listed, placeOf, useAddingFiles, type AddingFiles } from './useAddingFiles'
import { useFileOpening } from './useFileOpening'
import { useLiveFiles } from './useLiveFiles'

export { alreadyFiledInWords, FILES_QUERIES }

/** A file as the tab draws it: its record, with the tags it carries by name. */
export interface FileRow extends ClientFile {
  /** Its tags as the practice's list has them, in the list's order. A tag the list no longer has is left out. */
  tagList: FileTagSummary[]
  /** Where else the same content is filed, in words, as far as this person may be told; null, or left out, when it is filed nowhere else. */
  sameAs?: string | null
}

/**
 * What stands between the person and the client's folder on this PC, most
 * pressing first; null when the folder is there to use. The list of files is
 * drawn whatever this says: it comes from the index.
 */
export type FilesNotice =
  | { kind: 'unset'; canOpenSettings: boolean }
  | { kind: 'unconnected'; canOpenSettings: boolean }
  | { kind: 'unreachable' }
  | { kind: 'mismatch'; canOpenSettings: boolean }
  | { kind: 'not_made' }
  | { kind: 'missing'; folderName: string }

export interface ClientFilesTabReady extends AddingFiles {
  state: 'ready'
  /** Every file the index holds for the client, in the order of their places. */
  files: FileRow[]
  /** The size of the files that are there: in the folder, or sealed. */
  totalBytes: number
  notice: FilesNotice | null
  /** The client's folder on this PC, for display; null while it isn't there to show. */
  folderPath: string | null
  /** Opens a file in its own program, or shows it in its folder when its type isn't one that opens from here. */
  openFile: (file: FileRow) => void
  showInFolder: (file: FileRow) => void
  /** True while the client's folder is there to open on this PC. */
  canOpenFolder: boolean
  openFolder: () => void
  openingFolder: boolean
  makeFolder: () => void
  makingFolder: boolean
  /** Settings → Client folders. */
  openSettings: () => void
  /** Reads the list again, which also looks again for the place. */
  tryAgain: () => void
  trying: boolean
  /** What is typed in the search box: the list is cut down as each key is pressed. */
  search: string
  setSearch: (search: string) => void
  grouping: FileGrouping
  setGrouping: (grouping: FileGrouping) => void
  /** The groupings offered, in words. */
  groupings: ReadonlyArray<{ value: FileGrouping; label: string }>
  /** The column the tables are sorted by, by its id; null for the order the files come in, which is by name. */
  sort: SortState | null
  setSort: (sort: SortState | null) => void
  /** The files the search leaves, in name order, under the headings of the grouping chosen (one group with no title when there is none). */
  groups: Array<FileGroup<FileRow>>
  /** How many files the search leaves. */
  shown: number
  /** The files ticked, by their records' ids: kept while the search and the grouping change, and dropped when the client does. */
  ticked: ReadonlySet<RowKey>
  setTicked: (keys: Set<RowKey>) => void
  /** The ticked files that are still listed, in the list's order, whether or not the search shows them. */
  tickedFiles: FileRow[]
  untickAll: () => void
  /** The files the search leaves that are missing from the folder, in name order: listed last, under their own heading, whatever the grouping. */
  missing: FileRow[]
  /** True for a partner, who may forget a missing file's record. */
  canForget: boolean
  /** Asks first; then the record and its tags go, and no file is deleted. */
  forget: (file: FileRow) => void
  /** The client's sub-folders, for the dialogs that move a file. */
  subFolders: readonly string[]
  /** The file the file dialog is open on; null when it is shut. */
  editing: FileRow | null
  edit: (file: FileRow) => void
  closeEditing: () => void
  /** The files the tag picker is open on, as the list has them now; null when it is shut, or once none of them is listed any more. */
  tagging: FileRow[] | null
  tag: (files: readonly FileRow[]) => void
  closeTagging: () => void
  /** The files the move dialog is open on, as the list had them when it opened; null when it is shut. */
  moving: FileRow[] | null
  move: (files: readonly FileRow[]) => void
  closeMoving: () => void
  /** The seal or the unseal dialog while one is open, with the files it was opened on, as the list had them then; null when both are shut. */
  sealing: { mode: 'seal' | 'unseal'; files: FileRow[] } | null
  seal: (files: readonly FileRow[]) => void
  unseal: (files: readonly FileRow[]) => void
  closeSealing: () => void
  /** True for a manager or a partner, who may unseal a file. */
  canUnseal: boolean
}

export type ClientFilesTabState = { state: 'loading' } | { state: 'error'; error: ApiCallError; retry: () => void; retrying: boolean } | ClientFilesTabReady

const NO_TICKS: ReadonlySet<RowKey> = new Set()

const under = (elsewhere: readonly FileElsewhere[]): string => elsewhere.map((file) => `${file.fileName} under ${file.client.name}`).join(', ')
/** Files under clients that are not named: those past the first ten, and those under clients the person may not see. */
function unnamed(count: number, alone: boolean): string {
  if (count === 0) return ''
  if (alone) return count === 1 ? 'a file under another client' : `${count} files under other clients`
  return count === 1 ? 'one more under another client' : `${count} more under other clients`
}

/** Where else a file's content is filed, in words: the client's other files that hold it, then other clients', never naming one the person may not see. */
export function sameContentInWords(file: ClientFile, same: SameContent, files: readonly ClientFile[]): string | null {
  const here = same.files.filter((id) => id !== file.id).flatMap((id) => files.filter((other) => other.id === id))
  const more = same.elsewhereMore + same.hidden
  if (!here.length && !same.elsewhere.length && !more) return null
  const named = here.map((other) => `${other.fileName} (${other.state === 'sealed' ? 'sealed' : placeOf(other.subFolder)})`).join(', ')
  return `Same content as ${listed([named, under(same.elsewhere), unnamed(more, !named && !same.elsewhere.length)])}`
}

const GROUPINGS = FILE_GROUPINGS.map((value) => ({ value, label: FILE_GROUPING_LABELS[value] }))

/** The tree of tags as a table by id, in the list's own order. */
export function tagsById(tree: readonly FileTag[]): Map<number, FileTagSummary> {
  const byId = new Map<number, FileTagSummary>()
  const walk = (tags: readonly FileTag[]): void => {
    for (const { id, name, colour, kind, parentId, children } of tags) {
      byId.set(id, { id, name, colour, kind, parentId })
      walk(children)
    }
  }
  walk(tree)
  return byId
}

export function useClientFilesTab(clientId: number): ClientFilesTabState {
  const role = useActor()?.role
  // Kept live (P11.56): the list and the tags are read again when this client's files changed, or files changed with no client named.
  const queryClient = useQueryClient()
  const readAgain = useCallback((): void => {
    void queryClient.invalidateQueries({ queryKey: apiQueryKey('files.list', { clientId }) })
    void queryClient.invalidateQueries({ queryKey: ['fileTags.list'] })
  }, [queryClient, clientId])
  useLiveFiles(readAgain, (clientIds) => clientIds === null || clientIds.includes(clientId))
  const q = useApiQuery('files.list', { clientId })
  const tags = useApiQuery('fileTags.list', undefined)
  const [editing, setEditing] = useState<FileRow | null>(null)
  const [search, setSearch] = useState('')
  const [grouping, setGrouping] = useState<FileGrouping>('none')
  const [sort, setSort] = useState<SortState | null>(null)
  /** The ticks, with the client they are for: another client's are no ticks here. */
  const [ticks, setTicks] = useState<{ clientId: number; ids: ReadonlySet<RowKey> }>({ clientId, ids: NO_TICKS })
  const confirm = useConfirm()
  const forgetFile = useApiMutation('files.forget', { invalidates: FILES_QUERIES })
  /** The files the tag picker is open on, by id: the picker reads them from the list, so a tag put on meanwhile is seen. */
  const [taggingIds, setTaggingIds] = useState<readonly number[] | null>(null)
  /** The files the move dialog is open on: as they were when it opened, so what it says afterwards is about the files it was asked to move. */
  const [moving, setMoving] = useState<FileRow[] | null>(null)
  const [sealing, setSealing] = useState<{ mode: 'seal' | 'unseal'; files: FileRow[] } | null>(null)
  const adding = useAddingFiles(clientId, q.data)
  const opening = useFileOpening()
  const folder = useApiMutation('files.openFolder')
  const make = useApiMutation('files.makeFolder', { invalidates: FILES_QUERIES })

  if (q.isError) return { state: 'error', error: q.error, retry: () => void q.refetch(), retrying: q.isFetching }
  if (!q.data) return { state: 'loading' }
  const d = q.data

  const names = tagsById(tags.data ?? [])
  const order = [...names.keys()]
  const files: FileRow[] = d.files.map((file) => ({
    ...file,
    tagList: [...file.tags]
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))
      .map((id) => names.get(id))
      .filter((tag): tag is FileTagSummary => tag !== undefined),
    sameAs: file.sameContent !== null && d.sameContent[file.sameContent] ? sameContentInWords(file, d.sameContent[file.sameContent], d.files) : null
  }))

  // The search, then name order (the tables sort by a column from there, files that tie staying in name order), then the groups.
  const left = sortFiles(filterFiles(files, search, [], [], names))
  // A missing file is in no folder now: it is listed last, under its own heading, whatever the grouping.
  const groups = groupFiles(
    left.filter((file) => file.state !== 'missing'),
    grouping,
    names
  )
  const missing = left.filter((file) => file.state === 'missing')

  const ticked = ticks.clientId === clientId ? ticks.ids : NO_TICKS
  const tickedFiles = files.filter((file) => ticked.has(file.id))

  const stillListed = taggingIds === null ? [] : files.filter((file) => taggingIds.includes(file.id))
  const tagging = stillListed.length ? stillListed : null

  const manager = roleAtLeast(role, 'manager')
  const made = d.folder?.state === 'made'
  const notice: FilesNotice | null =
    d.location === 'unset'
      ? { kind: 'unset', canOpenSettings: roleAtLeast(role, 'partner') }
      : d.location === 'unconnected'
        ? { kind: 'unconnected', canOpenSettings: manager }
        : d.location === 'unreachable'
          ? { kind: 'unreachable' }
          : d.location === 'mismatch'
            ? { kind: 'mismatch', canOpenSettings: manager }
            : d.folder?.state === 'missing'
              ? { kind: 'missing', folderName: d.folder.name }
              : made
                ? null
                : { kind: 'not_made' }

  const forget = async (file: FileRow): Promise<void> => {
    if (!(await confirm({ title: `Forget “${file.fileName}”?`, body: 'Its record and its tags go. No file is deleted.', confirmLabel: 'Forget it', tone: 'danger' }))) return
    forgetFile.mutate({ id: file.id }, { onSuccess: () => toast.success('Record forgotten', { description: file.fileName }), onError: (err) => toast.error(`${file.fileName} couldn’t be forgotten`, { description: err.message }) })
  }

  return {
    state: 'ready',
    ...adding,
    files,
    totalBytes: d.files.reduce((sum, file) => (file.state === 'missing' ? sum : sum + file.sizeBytes), 0),
    notice,
    folderPath: d.folder?.path ?? null,
    openFile: opening.openFile,
    showInFolder: opening.showInFolder,
    canOpenFolder: d.location === 'ready' && made,
    openFolder: () => folder.mutate({ clientId }, { onError: (err) => toast.error('The folder couldn’t be opened', { description: err.message }) }),
    openingFolder: folder.isPending,
    makeFolder: () =>
      make.mutate(
        { clientId },
        { onSuccess: (made) => toast.success('The folder is made', { description: made.name }), onError: (err) => toast.error('The folder couldn’t be made', { description: err.message }) }
      ),
    makingFolder: make.isPending,
    openSettings: () => navigate('settings', { section: 'clientFolders' }),
    tryAgain: () => void q.refetch(),
    trying: q.isFetching,
    search,
    setSearch,
    grouping,
    setGrouping,
    groupings: GROUPINGS,
    sort,
    setSort,
    groups,
    shown: left.length,
    missing,
    canForget: d.can.forget,
    forget: (file) => void forget(file),
    ticked,
    setTicked: (ids) => setTicks({ clientId, ids }),
    tickedFiles,
    untickAll: () => setTicks({ clientId, ids: NO_TICKS }),
    subFolders: d.subFolders,
    editing,
    edit: setEditing,
    closeEditing: () => setEditing(null),
    tagging,
    tag: (chosenFiles) => setTaggingIds(chosenFiles.map((file) => file.id)),
    closeTagging: () => setTaggingIds(null),
    moving,
    move: (chosenFiles) => setMoving([...chosenFiles]),
    closeMoving: () => setMoving(null),
    sealing,
    seal: (chosenFiles) => setSealing({ mode: 'seal', files: [...chosenFiles] }),
    unseal: (chosenFiles) => setSealing({ mode: 'unseal', files: [...chosenFiles] }),
    closeSealing: () => setSealing(null),
    canUnseal: manager
  }
}
