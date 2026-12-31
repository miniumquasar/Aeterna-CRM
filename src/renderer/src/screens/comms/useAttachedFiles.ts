/**
 * The client's files that go with an email being written: state and actions
 * for AttachedFilesView.tsx, which draws what this returns (block 11D,
 * 08 §7.4; 03_UI_Spec §7.1, OD-2 strict). Owned by the comms domain.
 *
 * `email.status` says whether files can go and how (`files`): with the email,
 * or shown in a window for a person to drag into the mail app. Null, with
 * nothing drawn, while the app sends none. `files.list` is read once somebody
 * looks for a file. Only the files' numbers are sent; the main process reads
 * them, and holds them to the client and to the limit.
 *
 *   const attached = useAttachedFiles(client.id, status.files)
 *   sendEmail.mutate({ …, files: attached?.ids })
 */
import { useState } from 'react'
import type { EmailFilesStatus } from '@shared/contracts/comms'
import type { ClientFile } from '@shared/contracts/files'
import { MOST_EMAIL_FILES } from '@shared/domain/comms'
import { formatBytes } from '@renderer/components/system/format'
import { useApiQuery, type ApiCallError } from '@renderer/lib/api'

/** As many as the list shows before somebody narrows it. */
const SHOWN = 50

export interface AttachedFiles {
  how: EmailFilesStatus['how']
  /** What is attached, in the order it was chosen. */
  files: ClientFile[]
  leaveOut: (file: ClientFile) => void
  /** What they come to, and why they can't all go; null when they can. */
  total: string
  tooMuch: string | null
  /** The list to choose from, once it is open. */
  choosing: {
    search: string
    setSearch: (text: string) => void
    loading: boolean
    problem: { error: ApiCallError; retry: () => void; retrying: boolean } | null
    /** The files that match, the newest first, and how many more there are. */
    found: ClientFile[]
    more: number
    toggle: (file: ClientFile) => void
    isChosen: (file: ClientFile) => boolean
    /** As many as one email takes are chosen. */
    full: boolean
  } | null
  openList: () => void
  closeList: () => void
  /** The files' numbers, for sending. */
  ids: number[]
}

const matches = (file: ClientFile, words: readonly string[]): boolean => {
  const text = `${file.fileName} ${file.folder}`.toLocaleLowerCase('en-GB')
  return words.every((word) => text.includes(word))
}

export function useAttachedFiles(clientId: number, status: EmailFilesStatus | undefined): AttachedFiles | null {
  const [files, setFiles] = useState<ClientFile[]>([])
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const list = useApiQuery('files.list', { clientId }, { enabled: open && !!status })
  if (!status) return null

  const words = search.toLocaleLowerCase('en-GB').split(/\s+/).filter(Boolean)
  const found = (list.data?.files ?? []).filter((file) => file.state !== 'missing' && matches(file, words)).sort((a, b) => (b.modifiedAt ?? b.addedAt).localeCompare(a.modifiedAt ?? a.addedAt))
  const bytes = files.reduce((n, file) => n + file.sizeBytes, 0)
  const isChosen = (file: ClientFile): boolean => files.some((f) => f.id === file.id)
  const leaveOut = (file: ClientFile): void => setFiles((before) => before.filter((f) => f.id !== file.id))

  return {
    how: status.how,
    files,
    leaveOut,
    total: formatBytes(bytes),
    tooMuch: status.how === 'attached' && bytes > status.mostBytes ? `Together they come to ${formatBytes(bytes)}, and an email takes at most ${formatBytes(status.mostBytes)}. Leave some out.` : null,
    choosing: open
      ? {
          search,
          setSearch,
          loading: list.isLoading,
          problem: list.isError ? { error: list.error, retry: () => void list.refetch(), retrying: list.isFetching } : null,
          found: found.slice(0, SHOWN),
          more: Math.max(0, found.length - SHOWN),
          toggle: (file) => (isChosen(file) ? leaveOut(file) : setFiles((before) => [...before, file])),
          isChosen,
          full: files.length >= MOST_EMAIL_FILES
        }
      : null,
    openList: () => setOpen(true),
    closeList: () => setOpen(false),
    ids: files.map((file) => file.id)
  }
}
