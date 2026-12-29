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
 * Files dropped on the tab (useAddDropped()): added to the sub-folder of the
 * row or the group they are dropped on, else where new files go; sealed
 * wherever they are dropped when that is what is chosen. While they are
 * dragged over the tab, `dropWords` says where they would go. The tab reads
 * no path: it hands the files to the bridge.
 *
 * `files.paste`: what the clipboard holds, a copied file or a picture, read
 * by the main process and added where new files go. By the button, or by
 * Ctrl V (⌘V on a Mac) while the focus is in the tab, on its name in the row
 * of tabs, or nowhere, and no text box or dialog has it. A clipboard with
 * nothing to file is a quiet notice, not an error.
 *
 *   const adding = useAddingFiles(clientId, q.data)
 */
import { useEffect, useRef, useState, type DragEvent } from 'react'
import type { AddFilesResult, AlreadyFiled, ClientFiles } from '@shared/contracts/files'
import type { Channel } from '@shared/ipc/contract'
import { useReadOnly } from '@renderer/components/licence/useLicence'
import { useAddDropped, useApiMutation, type ApiCallError } from '@renderer/lib/api'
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
  /** True while files chosen or dropped are being added. */
  adding: boolean
  /** Adds what the clipboard holds to `target`. */
  paste: () => void
  pasting: boolean
  /** Where what is being dragged over the tab would go, in words; null while nothing is. */
  dropWords: string | null
  /** What the tab's outermost element hears of files dragged over it. */
  dropArea: {
    onDragOver: (e: DragEvent<HTMLElement>) => void
    onDragLeave: (e: DragEvent<HTMLElement>) => void
    onDrop: (e: DragEvent<HTMLElement>) => void
  }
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

/** Whether this is a text box, which takes the text dragged into it itself. */
const isTextBox = (at: EventTarget): boolean => at instanceof Element && at.closest('input, textarea') !== null
/** Where new files go, as a request says it. */
const asRequest = (clientId: number, to: string): { clientId: number; sealAs: 'identity' } | { clientId: number; subFolder: string } =>
  to === SEALED_IDENTITY ? { clientId, sealAs: 'identity' } : { clientId, subFolder: to.slice(FOLDER.length) }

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
  const told = (r: AddFilesResult, clientId: number): void => {
    if (r.cancelled) return
    if (r.added.length) toast.success(plural(r.added.length, 'file') + ' added', { description: r.added.map((x) => x.fileName).join(', ') })
    setFiled({ clientId, notes: r.added.flatMap((x) => (x.already ? [{ id: x.id, name: x.fileName, words: alreadyFiledInWords(x.already) }] : [])) })
    for (const s of r.skipped) toast.warning(`${s.name} wasn’t added`, { description: s.reason })
  }

  const notAdded = (err: ApiCallError): void => void toast.error('The files couldn’t be added', { description: err.message })
  const addFiles = (): void =>
    add.mutate(asRequest(clientId, target), { onSuccess: (r) => told(r, clientId), onError: notAdded })

  // Files dropped on the tab.
  const { readOnly } = useReadOnly()
  const drop = useAddDropped({ invalidates: FILES_QUERIES, onSuccess: (r, sent) => told(r, sent.req.clientId), onError: notAdded })
  /** Where a drop would go now; null while nothing is dragged over the tab. */
  const [over, setOver] = useState<string | null>(null)
  /** Where a drop at this point goes: the sub-folder of the row under the pointer, or of the group. A choice to seal stands wherever that is. */
  const targetAt = (at: EventTarget): string => {
    if (target === SEALED_IDENTITY || !(at instanceof Element)) return target
    const row = at.closest('[data-row-key]')
    const file = row ? list?.files.find((f) => String(f.id) === row.getAttribute('data-row-key')) : undefined
    const named = file ? FOLDER + (file.subFolder ?? '') : at.closest('[data-group]')?.getAttribute('data-group')
    return targets.some((t) => t.value === named) && named ? named : target
  }
  const dropArea: AddingFiles['dropArea'] = {
    onDragOver: (e) => {
      // A dialog of the tab's is drawn elsewhere on the page, though its events pass through here.
      if (!e.currentTarget.contains(e.target as Node)) return
      if (isTextBox(e.target) && !e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = readOnly ? 'none' : 'copy'
      setOver(targetAt(e.target))
    },
    onDragLeave: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null)
    },
    onDrop: (e) => {
      setOver(null)
      if (!e.currentTarget.contains(e.target as Node) || (isTextBox(e.target) && !e.dataTransfer.types.includes('Files'))) return
      e.preventDefault()
      const dropped = [...e.dataTransfer.files]
      if (dropped.length) drop.mutate({ req: asRequest(clientId, targetAt(e.target)), files: dropped })
      else toast.warning('Nothing was added', { description: 'Only files can be added. Drop them from File Explorer or Finder.' })
    }
  }

  // Pasting on the tab.
  const pasting = useApiMutation('files.paste', {
    invalidates: FILES_QUERIES,
    onSuccess: (r, sent) => told(r, sent.clientId),
    onError: (err) => (err.field === 'clipboard' ? toast.info('Nothing to paste', { description: err.message }) : notAdded(err))
  })
  const paste = (): void => {
    if (!pasting.isPending) pasting.mutate(asRequest(clientId, target))
  }
  const latestPaste = useRef(paste)
  useEffect(() => {
    latestPaste.current = paste
  })
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const at = e.target
      if (!(at instanceof Element) || isTextBox(at) || document.querySelector('[aria-modal="true"]')) return
      // The tab's outermost element carries data-files-tab: a paste anywhere else on the page is for something else.
      if (at !== document.body && !at.closest('[data-files-tab], [role="tab"]')) return
      e.preventDefault()
      latestPaste.current()
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])

  const overLabel = targets.find((t) => t.value === over)?.label

  return {
    targets,
    target,
    setTarget: setChosen,
    addFiles,
    adding: add.isPending || drop.isPending,
    dropWords: over === null ? null : readOnly ? 'Nothing can be changed while AETERNA CRM is read-only' : over === SEALED_IDENTITY ? 'Drop to add sealed, as an identity document' : `Drop to add to ${overLabel ?? target}`,
    dropArea,
    paste,
    pasting: pasting.isPending,
    alreadyFiled: filed.clientId === clientId ? filed.notes : [],
    dismissAlreadyFiled: () => setFiled({ clientId, notes: [] })
  }
}
