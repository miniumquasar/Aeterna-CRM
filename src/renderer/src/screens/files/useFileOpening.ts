/**
 * Opening a file, and showing it in its folder, for the two files lists
 * (the client file's Files tab and the list of every client's files; block
 * 11B, 08 §5.4). Owned by the files domain.
 *
 * `files.open` opens a file in its own program, where it is, and a sealed
 * one as a read-only copy; a file that is no document type is shown in its
 * folder instead, and a toast says so, with why. `files.show` shows a file
 * in its folder. Each names the file by its record: no path is sent.
 *
 *   const { openFile, showInFolder } = useFileOpening()
 */
import { useApiMutation } from '@renderer/lib/api'
import { toast } from '@renderer/stores/toast'

/** What opening needs of a file: its record, and its name for the words. */
export interface OpenableFile {
  id: number
  fileName: string
}

export interface FileOpening {
  openFile: (file: OpenableFile) => void
  showInFolder: (file: OpenableFile) => void
}

export function useFileOpening(): FileOpening {
  const open = useApiMutation('files.open')
  const show = useApiMutation('files.show')
  const openFile = (file: OpenableFile): void =>
    open.mutate(
      { id: file.id },
      {
        onSuccess: (r) => {
          if (r.shownInFolder) toast.info(`${file.fileName} is shown in its folder`, { description: 'Only document types open from here (PDFs, Office files, pictures…), so nothing is ever run by mistake.' })
        },
        onError: (err) => toast.error(`${file.fileName} couldn’t be opened`, { description: err.message })
      }
    )
  return {
    openFile,
    showInFolder: (file) => show.mutate({ id: file.id }, { onError: (err) => toast.error('The folder couldn’t be opened', { description: err.message }) })
  }
}
