/**
 * What the two files lists draw alike (block 11B; 03_UI_Spec §7.6): the
 * client file's Files tab and the list of every client's files. The columns
 * that say what a file is, and the notice, in words with its one step, for
 * whatever stands between this PC and the client folders. Visual only
 * (CLAUDE.md, State Separation): nothing here calls anything. Owned by the
 * files domain. Moved here word for word from ClientFilesTabView.tsx when
 * the second list needed them (P11.58a).
 */
import { Copy, FileArchive, FileSpreadsheet, FileText, FolderInput, FolderPlus, FolderSearch, Image, Link2, Lock, Mail, RefreshCw, Settings2, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { ClientFile, FileTagSummary } from '@shared/contracts/files'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Banner, type BannerTone } from '@renderer/components/system/Banner'
import { formatBytes } from '@renderer/components/system/format'
import { GlassBadge, GlassButton, VisuallyHidden, type Column } from '@renderer/components/ui'
import { formatDate } from '@renderer/lib/format'
import { PersonChip } from '@renderer/screens/clients/kit/ui'
import type { FilesNotice } from './useClientFilesTab'

function iconFor(ext: string): LucideIcon {
  if (['png', 'jpg', 'jpeg', 'gif', 'bmp', 'tif', 'tiff', 'heic', 'webp'].includes(ext)) return Image
  if (['xls', 'xlsx', 'xlsm', 'xlsb', 'csv', 'ods', 'numbers'].includes(ext)) return FileSpreadsheet
  if (ext === 'zip') return FileArchive
  if (ext === 'eml' || ext === 'msg') return Mail
  return FileText
}

/** Each thing that can stand between this PC and the client's folder, in words. */
const NOTICE: Record<FilesNotice['kind'], { tone: BannerTone; icon: LucideIcon; title: string }> = {
  unset: { tone: 'info', icon: FolderInput, title: 'Client folders have no place yet' },
  unconnected: { tone: 'warning', icon: Link2, title: 'This PC isn’t connected to the client folders' },
  unreachable: { tone: 'warning', icon: TriangleAlert, title: 'The client folders can’t be reached just now' },
  mismatch: { tone: 'danger', icon: TriangleAlert, title: 'The folder this PC is connected to isn’t the practice’s client folders' },
  not_made: { tone: 'info', icon: FolderPlus, title: 'This client’s folder isn’t made yet' },
  missing: { tone: 'warning', icon: FolderSearch, title: 'This client’s folder is missing' }
}

/** The sentence under a notice's title: what it means here, and who takes the step when this person can't. */
function noticeBody(notice: FilesNotice, everyClient: boolean): string {
  switch (notice.kind) {
    case 'unset':
      return `${notice.canOpenSettings ? 'Choose where they are kept in Settings → Client folders.' : 'A partner chooses where client folders are kept.'}${everyClient ? '' : ' Until then a file can only be added sealed, as an identity document.'}`
    case 'unconnected':
      return `The practice’s client folders have a place, but this PC isn’t connected to it yet. ${notice.canOpenSettings ? 'Connect it in Settings → Client folders.' : 'A manager or a partner connects this PC.'}`
    case 'unreachable':
      return 'A drive may be unplugged, or the share may be off. The list below is what the last scan found.'
    case 'mismatch':
      return notice.canOpenSettings ? 'Settings → Client folders says why, and connects this PC to the right folder.' : 'A manager or a partner connects this PC.'
    case 'not_made':
      return 'It is made with their first file, at the next scan, or now.'
    case 'missing':
      return `${notice.folderName} wasn’t found in the client folders. It may have been moved, renamed or deleted outside the app. The files listed below are its records.`
  }
}

export interface FilesNoticeBannerProps {
  notice: FilesNotice
  /** True on the list of every client's files: the words are of the client folders, not of one client's folder. */
  everyClient?: boolean
  openSettings: () => void
  tryAgain: () => void
  trying: boolean
  /** Only a client's own tab makes a folder. */
  makeFolder?: () => void
  makingFolder?: boolean
}

/** A notice with its one step. */
export function FilesNoticeBanner({ notice, everyClient = false, openSettings, tryAgain, trying, makeFolder, makingFolder = false }: FilesNoticeBannerProps): JSX.Element {
  const { tone, icon, title } = NOTICE[notice.kind]
  const settings = 'canOpenSettings' in notice && notice.canOpenSettings
  return (
    <Banner
      tone={tone}
      icon={icon}
      label={everyClient ? 'The client folders' : 'The client’s folder'}
      title={title}
      body={noticeBody(notice, everyClient)}
      testId="files-notice"
      actions={
        settings ? (
          <GlassButton size="sm" icon={Settings2} onClick={openSettings} data-testid="files-open-settings">
            Open Settings
          </GlassButton>
        ) : notice.kind === 'unreachable' ? (
          <GlassButton size="sm" icon={RefreshCw} loading={trying} onClick={tryAgain} data-testid="files-try-again">
            Try again
          </GlassButton>
        ) : (notice.kind === 'not_made' || notice.kind === 'missing') && makeFolder ? (
          <WriteButton size="sm" icon={FolderPlus} loading={makingFolder} onClick={makeFolder} data-testid="files-make-folder">
            Make the folder
          </WriteButton>
        ) : undefined
      }
    />
  )
}

/** A missing file's line under its name: since when it has been missing, and how its record came to be. */
function missingFacts(x: ShownFile): string {
  const added = formatDate(x.addedAt.slice(0, 10))
  const since = x.missingSince ? `Missing since ${formatDate(x.missingSince.slice(0, 10))}` : 'Missing'
  return `${since} · ${x.addedBy ? `added ${added} by ${x.addedBy.name}` : `found in the folder ${added}`}`
}

/** What the shared columns read of a file: a client's own list has it, and so has the list of every client's. */
export type ShownFile = Pick<ClientFile, 'fileName' | 'extension' | 'state' | 'missingSince' | 'addedAt' | 'addedBy' | 'note' | 'folder' | 'sizeBytes' | 'modifiedAt'> & {
  tagList: readonly FileTagSummary[]
  /** Where else the file's content is filed, in words; only a client's own list says. */
  sameAs?: string | null
}

/**
 * The columns both files lists share: File (the name, with its state, its
 * note and its tags under it), Folder, Size, Modified and Added. Each sorts
 * by its own value, or, for a list the main process puts in order, by
 * `order` (the row's place in that order), so the table keeps it.
 */
export function fileDataColumns<T extends ShownFile>(order?: (row: T) => number): Array<Column<T>> {
  const by = <V extends string | number>(own: (x: T) => V): ((x: T) => string | number) => order ?? own
  return [
    {
      id: 'name',
      header: 'File',
      sortValue: by((x) => x.fileName),
      cell: (x) => {
        const Icon = iconFor(x.extension)
        return (
          // The column takes the room the others leave, and never under 12rem. The inner box adds nothing to the table's
          // least width, so a long name is cut short (and shown whole in its hint) and the table isn't widened by it.
          <span className="block min-w-[12rem]">
            <span className="flex w-0 min-w-full items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text" aria-hidden>
                <Icon size={15} strokeWidth={1.8} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate font-medium text-fg" title={x.fileName}>
                    {x.fileName}
                  </span>
                  {x.state === 'sealed' && (
                    <GlassBadge tone="accent" size="sm" icon={Lock} className="shrink-0">
                      Sealed
                    </GlassBadge>
                  )}
                  {x.state === 'missing' && (
                    <GlassBadge tone="warning" size="sm" icon={TriangleAlert} className="shrink-0">
                      Missing
                    </GlassBadge>
                  )}
                  {x.sameAs && (
                    <GlassBadge tone="info" size="sm" icon={Copy} className="shrink-0">
                      Copy
                    </GlassBadge>
                  )}
                </span>
                {x.state === 'missing' && <span className="block truncate text-xs text-fg-muted">{missingFacts(x)}</span>}
                {x.sameAs && (
                  <span className="block truncate text-xs text-fg-muted" title={x.sameAs}>
                    {x.sameAs}
                  </span>
                )}
                {x.note && (
                  <span className="block truncate text-xs text-fg-muted" title={x.note}>
                    {x.note}
                  </span>
                )}
                {x.tagList.length > 0 && (
                  <span className="mt-1 flex flex-wrap gap-1 pb-0.5">
                    <VisuallyHidden>Tags: </VisuallyHidden>
                    {x.tagList.map((tag) => (
                      <GlassBadge key={tag.id} tone={tag.colour} size="sm">
                        {tag.name}
                      </GlassBadge>
                    ))}
                  </span>
                )}
              </span>
            </span>
          </span>
        )
      }
    },
    {
      id: 'folder',
      header: 'Folder',
      width: '9.5rem',
      sortValue: by((x) => x.folder),
      cell: (x) =>
        x.state === 'sealed' ? (
          <span className="text-fg-subtle">—</span>
        ) : x.folder ? (
          <span className="block max-w-[8rem] truncate text-fg" title={x.folder}>
            {x.folder}
          </span>
        ) : (
          <span className="whitespace-nowrap text-fg-muted">Top of the folder</span>
        )
    },
    // What is shown narrows with the window (03_UI_Spec §7.6): size from 1,536 px wide, the two dates from 1,280 px.
    { id: 'size', header: 'Size', width: '6.5rem', align: 'end', hideBelow: '2xl', sortValue: by((x) => x.sizeBytes), cell: (x) => <span className="tabular whitespace-nowrap text-fg-muted">{formatBytes(x.sizeBytes)}</span> },
    {
      id: 'modified',
      header: 'Modified',
      width: '8rem',
      hideBelow: 'xl',
      sortValue: by((x) => x.modifiedAt ?? ''),
      cell: (x) => <span className="tabular whitespace-nowrap text-fg">{formatDate(x.modifiedAt ? x.modifiedAt.slice(0, 10) : null)}</span>
    },
    {
      id: 'added',
      header: 'Added',
      width: '9rem',
      hideBelow: 'xl',
      sortValue: by((x) => x.addedAt),
      cell: (x) => (
        <span className="block min-w-0">
          <span className="tabular block text-fg">{formatDate(x.addedAt.slice(0, 10))}</span>
          <PersonChip person={x.addedBy} fallback="Found in the folder" />
        </span>
      )
    },
  ]
}
