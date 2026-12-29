/**
 * Adding files to a client's folder from the client file's Files tab: where
 * new files go, and the ways to add them. Owned by the files domain (block
 * 11B, 08 §5.4); used by useClientFilesTab(), which hands on what this
 * returns.
 *
 * `files.add`: the main process shows the file dialog and copies what is
 * chosen into the sub-folder, or adds it sealed as an identity document. A
 * toast says what was added, a warning names each file that wasn't, with
 * why, and the files whose content was filed already are kept for a notice.
 *
 *   const adding = useAddingFiles(clientId, q.data)
 */
import { useState } from 'react'
import type { AddFilesResult, AlreadyFiled, ClientFiles } from '@shared/contracts/files'
import type { Channel } from '@shared/ipc/contract'
import { useApiMutation } from '@renderer/lib/api'
import { plural } from '@renderer/lib/format'
import { toast } from '@renderer/stores/toast'

/** What a change to a client's files makes stale: the lists of files and of tags, and the stored documents a sealed file is. */
export const FILES_QUERIES: readonly Channel[] = ['files.list', 'fileTags.list', 'documents.list']

/** A file just added whose content was filed already, with where, in words. */
export interface AlreadyFiledNote {
  id: number
  name: string
  words: string
}

/** Where new files go, as the tab's list offers it. */
export interface AddTarget {
  value: string
  label: string
}

/** The list's entry that adds a file sealed, as an identity document, with no plain copy in the folder. */
export const SEALED_IDENTITY = 'sealed:identity'
const FOLDER = 'folder:'

/** What useAddingFiles() returns: part of what the tab draws. */
export interface AddingFiles {
  targets: readonly AddTarget[]
  target: string
  setTarget: (value: string) => void
  /** The main process shows the file dialog and copies what is chosen to `target`. */
  addFiles: () => void
  adding: boolean
  /** The files of the last add whose content was filed already; empty when there were none, or once the notice is put away. */
  alreadyFiled: AlreadyFiledNote[]
  dismissAlreadyFiled: () => void
}

/** Where a file lies, after its name: its sub-folder, or the top of the client's folder. */
export const placeOf = (subFolder: string | null): string => subFolder ?? 'the top of the folder'
/** The parts that say something, one after another. */
export const listed = (parts: readonly string[]): string => parts.filter(Boolean).join('; ')

/** Where an added file's content was filed already, in words, never naming a client the person may not see. */
export function alreadyFiledInWords(already: AlreadyFiled): string {
  const here = already.here.map((file) => `${file.fileName} (${placeOf(file.subFolder)})`).join(', ')
  const more = already.elsewhereMore + already.hidden
  const hereWords = here ? `here as ${here}${already.hereMore ? ` and ${already.hereMore} more` : ''}` : ''
  const elsewhere = already.elsewhere.length ? `under ${already.elsewhere.map((file) => `${file.client.name} as ${file.fileName}`).join(', ')}` : ''
  const others = more ? (here || elsewhere ? (more === 1 ? 'under one more client' : `under ${more} more clients`) : more === 1 ? 'under another client' : `under ${more} other clients`) : ''
  return `Already filed ${listed([hereWords, elsewhere, others])}`
}

/** Adding files to this client's folder; `list` is what `files.list` answered, once it has. */
export function useAddingFiles(clientId: number, list: ClientFiles | undefined): AddingFiles {
  const [chosen, setChosen] = useState<string | null>(null)
  /** The last add's files whose content was filed already, with the client they were added to. */
  const [filed, setFiled] = useState<{ clientId: number; notes: AlreadyFiledNote[] }>({ clientId, notes: [] })
  const add = useApiMutation('files.add', { invalidates: FILES_QUERIES })

  const targets: AddTarget[] = [...(list?.subFolders ?? []).map((name) => ({ value: FOLDER + name, label: name })), { value: SEALED_IDENTITY, label: 'Identity document (sealed)' }]
  const general = targets.find((t) => t.value === `${FOLDER}General`) ?? targets[0]
  const target = chosen !== null && targets.some((t) => t.value === chosen) ? chosen : general.value

  /** Says what an add came to. */
  const told = (r: AddFilesResult): void => {
    if (r.cancelled) return
    if (r.added.length) toast.success(plural(r.added.length, 'file') + ' added', { description: r.added.map((x) => x.fileName).join(', ') })
    setFiled({ clientId, notes: r.added.flatMap((x) => (x.already ? [{ id: x.id, name: x.fileName, words: alreadyFiledInWords(x.already) }] : [])) })
    for (const s of r.skipped) toast.warning(`${s.name} wasn’t added`, { description: s.reason })
  }

  const addFiles = (): void =>
    add.mutate(target === SEALED_IDENTITY ? { clientId, sealAs: 'identity' } : { clientId, subFolder: target.slice(FOLDER.length) }, {
      onSuccess: told,
      onError: (err) => toast.error('The files couldn’t be added', { description: err.message })
    })

  return {
    targets,
    target,
    setTarget: setChosen,
    addFiles,
    adding: add.isPending,
    alreadyFiled: filed.clientId === clientId ? filed.notes : [],
    dismissAlreadyFiled: () => setFiled({ clientId, notes: [] })
  }
}
