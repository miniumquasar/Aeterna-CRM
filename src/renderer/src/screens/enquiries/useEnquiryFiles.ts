/**
 * The files in an enquiry's folder: state and actions for
 * EnquiryFilesView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the intake domain.
 *
 * The channels:
 *  - `enquiryFiles.list`: the files, and where the client folders stand on
 *    this PC; read again when files change and when the window comes back to
 *    the front (useLiveFiles());
 *  - `enquiryFiles.add` (the main process shows the file dialog),
 *    `enquiryFiles.paste`, and files dropped on the card, which the bridge
 *    alone sends: each into the sub-folder chosen, while the enquiry is open;
 *  - `enquiryFiles.open`, `.show` and `.openFolder`.
 *
 * Every call names the enquiry or a file by its record: no path is sent.
 *
 *   <EnquiryFilesView {...useEnquiryFiles(enquiry)} />
 */
import { useCallback, useState, type DragEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { EnquiryFilesAdded } from '@shared/contracts/files'
import type { Enquiry } from '@shared/contracts/intake'
import { isOpenEnquiry } from '@shared/domain/intake'
import { roleAtLeast } from '@shared/domain/roles'
import type { Channel } from '@shared/ipc/contract'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { useAddDroppedToEnquiry, useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import type { ShownFile } from '@renderer/screens/files/filesKit'
import type { FilesNotice } from '@renderer/screens/files/useClientFilesTab'
import { useLiveFiles } from '@renderer/screens/files/useLiveFiles'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { toast } from '@renderer/stores/toast'

/** The sub-folders an enquiry's folder has: what they sent, and everything else. */
export const ENQUIRY_SUB_FOLDERS = ['Incoming', 'General'] as const
export type EnquirySubFolder = (typeof ENQUIRY_SUB_FOLDERS)[number]

const FILES_CHANGED: readonly Channel[] = ['enquiryFiles.list']

/** A file as the list draws it. Tags and notes come with the client. */
export type EnquiryFileRow = ShownFile & { id: number }

export interface EnquiryFilesState {
  /** Null while they are being read. */
  files: EnquiryFileRow[] | null
  problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
  /** What stands between this PC and the client folders; null when nothing does. */
  notice: FilesNotice | null
  openSettings: () => void
  tryAgain: () => void
  trying: boolean
  /** The enquiry is open, so files can be added. */
  canAdd: boolean
  subFolder: EnquirySubFolder
  setSubFolder: (name: EnquirySubFolder) => void
  addFiles: () => void
  adding: boolean
  paste: () => void
  pasting: boolean
  /** Where what is being dragged over the card would go, in words; null while nothing is. */
  dropWords: string | null
  dropArea: { onDragOver: (e: DragEvent<HTMLElement>) => void; onDragLeave: (e: DragEvent<HTMLElement>) => void; onDrop: (e: DragEvent<HTMLElement>) => void }
  openFile: (file: EnquiryFileRow) => void
  showInFolder: (file: EnquiryFileRow) => void
  /** The place is ready on this PC. */
  canOpenFolder: boolean
  openFolder: () => void
  openingFolder: boolean
}

export function useEnquiryFiles(enquiry: Enquiry): EnquiryFilesState {
  const role = useActor()?.role
  const { readOnly } = useReadOnly()
  const [subFolder, setSubFolder] = useState<EnquirySubFolder>('Incoming')
  const [over, setOver] = useState(false)
  const read = useApiQuery('enquiryFiles.list', { enquiryId: enquiry.id })
  const queryClient = useQueryClient()
  useLiveFiles(useCallback(() => void queryClient.invalidateQueries({ queryKey: ['enquiryFiles.list'] }), [queryClient]))

  /** Says what an add came to. */
  const told = (r: EnquiryFilesAdded): void => {
    if (r.added.length > 0) toast.success(`${plural(r.added.length, 'file')} added`, { description: r.added.map((file) => file.fileName).join(', ') })
    for (const skipped of r.skipped) toast.warning(`${skipped.name} wasn’t added`, { description: skipped.reason })
  }
  const notAdded = (err: ApiCallError): void => void toast.error('The files couldn’t be added', { description: err.message })
  const add = useApiMutation('enquiryFiles.add', { invalidates: FILES_CHANGED, onSuccess: told, onError: notAdded })
  const drop = useAddDroppedToEnquiry({ invalidates: FILES_CHANGED, onSuccess: told, onError: notAdded })
  const pasted = useApiMutation('enquiryFiles.paste', {
    invalidates: FILES_CHANGED,
    onSuccess: told,
    onError: (err) => (err.field === 'clipboard' ? void toast.info('Nothing to paste', { description: err.message }) : notAdded(err))
  })
  const open = useApiMutation('enquiryFiles.open')
  const show = useApiMutation('enquiryFiles.show')
  const folder = useApiMutation('enquiryFiles.openFolder', { invalidates: FILES_CHANGED, onError: (err) => void toast.error('The folder couldn’t be opened', { description: err.message }) })

  const canAdd = isOpenEnquiry(enquiry.status)
  const where = read.data?.location
  const manager = roleAtLeast(role, 'manager')
  const notice: FilesNotice | null =
    where === 'unset'
      ? { kind: 'unset', canOpenSettings: roleAtLeast(role, 'partner') }
      : where === 'unconnected' || where === 'mismatch'
        ? { kind: where, canOpenSettings: manager }
        : where === 'unreachable'
          ? { kind: 'unreachable' }
          : null

  return {
    files: read.data?.files.map((file) => ({ ...file, note: null, tagList: [] })) ?? null,
    problem: read.isError ? { error: read.error, retry: () => void read.refetch(), retrying: read.isFetching } : null,
    notice,
    openSettings: () => navigate('settings', { section: 'clientFolders' }),
    tryAgain: () => void read.refetch(),
    trying: read.isFetching,
    canAdd,
    subFolder,
    setSubFolder,
    addFiles: () => add.mutate({ enquiryId: enquiry.id, subFolder }),
    adding: add.isPending || drop.isPending,
    paste: () => pasted.mutate({ enquiryId: enquiry.id, subFolder }),
    pasting: pasted.isPending,
    dropWords: !over ? null : readOnly ? 'Nothing can be changed while AETERNA CRM is read-only' : canAdd ? `Drop to add to ${subFolder}` : 'This enquiry is lost: open it again to add files',
    dropArea: {
      onDragOver: (e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = readOnly || !canAdd ? 'none' : 'copy'
        setOver(true)
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      },
      onDrop: (e) => {
        setOver(false)
        e.preventDefault()
        if (readOnly || !canAdd) return
        const files = [...e.dataTransfer.files]
        if (files.length > 0) drop.mutate({ req: { enquiryId: enquiry.id, subFolder }, files })
        else toast.warning('Nothing was added', { description: 'Only files can be added. Drop them from File Explorer or Finder.' })
      }
    },
    openFile: (file) =>
      open.mutate(
        { id: file.id },
        {
          onSuccess: (r) => {
            if (r.shownInFolder) toast.info(`${file.fileName} is shown in its folder`, { description: 'Only document types open from here (PDFs, Office files, pictures…), so nothing is ever run by mistake.' })
          },
          onError: (err) => toast.error(`${file.fileName} couldn’t be opened`, { description: err.message })
        }
      ),
    showInFolder: (file) => show.mutate({ id: file.id }, { onError: (err) => toast.error('The folder couldn’t be opened', { description: err.message }) }),
    canOpenFolder: where === 'ready',
    openFolder: () => folder.mutate({ enquiryId: enquiry.id }),
    openingFolder: folder.isPending
  }
}
