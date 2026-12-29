/**
 * The client file's Files tab, drawn: the client's files as the index has
 * them (name, with its note and its tags under it, folder, size, modified,
 * added by; fewer columns as the window narrows), with Add files (to
 * the sub-folder chosen, or sealed as an identity document), Open the
 * folder, and a row's Open, Show in folder, Tags, Seal or Unseal, and Change; above the list, in words with
 * its one step, whatever stands between this PC and the client's folder.
 * A sealed file says "Sealed" beside a lock, and a missing one "Missing",
 * never the icon alone. Visual only (CLAUDE.md, State Separation;
 * 03_UI_Spec §7.1): everything the tab shows and does comes from
 * useClientFilesTab(). Owned by the files domain.
 */
import type { ReactNode } from 'react'
import {
  Copy, Eraser, ExternalLink, FileArchive, FileSearch, FileSpreadsheet, FileText, FolderInput, FolderOpen, FolderPlus, FolderSearch, Image,
  Link2, Lock, LockOpen, Mail, Pencil, RefreshCw, Settings2, Tags, TriangleAlert, X, type LucideIcon
} from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Banner, type BannerTone } from '@renderer/components/system/Banner'
import { formatBytes } from '@renderer/components/system/format'
import { GlassBadge, GlassButton, GlassCard, GlassTable, SearchInput, Segmented, Select, Tooltip, VisuallyHidden, type Column } from '@renderer/components/ui'
import { formatDate, plural } from '@renderer/lib/format'
import { PersonChip, QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { BulkBar } from '@renderer/screens/work/kit'
import type { ClientFilesTabReady, FileRow, FilesNotice } from './useClientFilesTab'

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

const MISSING_FROM_FOLDER = 'Missing from the folder'

const NO_FILES =
  'Add the engagement letter, signed accounts and anything else worth keeping, or put files in the client’s folder with File Explorer or Finder: ' +
  'the next scan lists them here. An identity document is added sealed, so it stays encrypted in the app.'

/** The sentence under a notice's title: what it means here, and who takes the step when this person can't. */
function noticeBody(notice: FilesNotice): string {
  switch (notice.kind) {
    case 'unset':
      return `${notice.canOpenSettings ? 'Choose where they are kept in Settings → Client folders.' : 'A partner chooses where client folders are kept.'} Until then a file can only be added sealed, as an identity document.`
    case 'unconnected':
      return `The practice’s client folders have a place, but this PC isn’t connected to it yet. ${notice.canOpenSettings ? 'Connect it in Settings → Client folders.' : 'A manager or a partner connects this PC.'}`
    case 'unreachable':
      return 'A drive may be unplugged, or the share may be off. The list below is what the last scan found.'
    case 'mismatch':
      return notice.canOpenSettings ? 'Settings → Client folders says why, and connects this PC to the right folder.' : 'A manager or a partner connects this PC.'
    case 'not_made':
      return 'It is made at the next scan, or now.'
    case 'missing':
      return `${notice.folderName} wasn’t found in the client folders. It may have been moved, renamed or deleted outside the app. The files listed below are its records.`
  }
}

type NoticeProps = Pick<ClientFilesTabReady, 'openSettings' | 'tryAgain' | 'trying' | 'makeFolder' | 'makingFolder'> & { notice: FilesNotice }

/** A notice with its one step. */
function Notice({ notice, openSettings, tryAgain, trying, makeFolder, makingFolder }: NoticeProps): JSX.Element {
  const { tone, icon, title } = NOTICE[notice.kind]
  const settings = 'canOpenSettings' in notice && notice.canOpenSettings
  return (
    <Banner
      tone={tone}
      icon={icon}
      label="The client’s folder"
      title={title}
      body={noticeBody(notice)}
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
        ) : notice.kind === 'not_made' || notice.kind === 'missing' ? (
          <WriteButton size="sm" icon={FolderPlus} loading={makingFolder} onClick={makeFolder} data-testid="files-make-folder">
            Make the folder
          </WriteButton>
        ) : undefined
      }
    />
  )
}

/** A missing file's line under its name: since when it has been missing, and how its record came to be. */
function missingFacts(x: FileRow): string {
  const added = formatDate(x.addedAt.slice(0, 10))
  const since = x.missingSince ? `Missing since ${formatDate(x.missingSince.slice(0, 10))}` : 'Missing'
  return `${since} · ${x.addedBy ? `added ${added} by ${x.addedBy.name}` : `found in the folder ${added}`}`
}

type RowActions = Pick<ClientFilesTabReady, 'showInFolder' | 'edit' | 'tag' | 'seal' | 'unseal' | 'canUnseal' | 'forget' | 'canForget'>

/** The table's columns, with each row's Show in folder, Tags, Seal or Unseal (Forget, for a partner, on a missing file), and Change. */
function fileColumns({ showInFolder, edit, tag, seal, unseal, canUnseal, forget, canForget }: RowActions): Array<Column<FileRow>> {
  return [
    {
      id: 'name',
      header: 'File',
      sortValue: (x) => x.fileName,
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
      sortValue: (x) => x.folder,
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
    { id: 'size', header: 'Size', width: '6.5rem', align: 'end', hideBelow: '2xl', sortValue: (x) => x.sizeBytes, cell: (x) => <span className="tabular whitespace-nowrap text-fg-muted">{formatBytes(x.sizeBytes)}</span> },
    {
      id: 'modified',
      header: 'Modified',
      width: '8rem',
      hideBelow: 'xl',
      sortValue: (x) => x.modifiedAt ?? '',
      cell: (x) => <span className="tabular whitespace-nowrap text-fg">{formatDate(x.modifiedAt ? x.modifiedAt.slice(0, 10) : null)}</span>
    },
    {
      id: 'added',
      header: 'Added',
      width: '9rem',
      hideBelow: 'xl',
      sortValue: (x) => x.addedAt,
      cell: (x) => (
        <span className="block min-w-0">
          <span className="tabular block text-fg">{formatDate(x.addedAt.slice(0, 10))}</span>
          <PersonChip person={x.addedBy} fallback="Found in the folder" />
        </span>
      )
    },
    {
      id: 'actions',
      header: '',
      // No wider than its buttons.
      width: '1%',
      align: 'end',
      cell: (x) => (
        <span className="flex justify-end gap-0.5" data-print="hide">
          <Tooltip content="Show in its folder" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={ExternalLink} aria-label={`Show ${x.fileName} in its folder`} disabled={x.state === 'missing'} onClick={(e) => (e.stopPropagation(), showInFolder(x))} />
          </Tooltip>
          <Tooltip content="Tags" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={Tags} aria-label={`Tags for ${x.fileName}`} onClick={(e) => (e.stopPropagation(), tag([x]))} />
          </Tooltip>
          {/* One place for both, so the buttons line up down the column: Unseal on a sealed file, Seal on any other. */}
          {x.state === 'sealed' ? (
            <Tooltip content={canUnseal ? 'Unseal' : 'A manager or a partner unseals a file'} describe={false}>
              <GlassButton size="sm" variant="ghost" iconOnly icon={LockOpen} aria-label={`Unseal ${x.fileName}`} disabled={!canUnseal} onClick={(e) => (e.stopPropagation(), unseal([x]))} />
            </Tooltip>
          ) : x.state === 'missing' && canForget ? (
            <Tooltip content="Forget its record" describe={false}>
              <GlassButton size="sm" variant="ghost" iconOnly icon={Eraser} aria-label={`Forget ${x.fileName}`} onClick={(e) => (e.stopPropagation(), forget(x))} />
            </Tooltip>
          ) : (
            <Tooltip content={x.state === 'missing' ? 'A missing file can’t be sealed' : 'Seal'} describe={false}>
              <GlassButton size="sm" variant="ghost" iconOnly icon={Lock} aria-label={`Seal ${x.fileName}`} disabled={x.state === 'missing'} onClick={(e) => (e.stopPropagation(), seal([x]))} />
            </Tooltip>
          )}
          <Tooltip content={x.state === 'missing' ? 'Change the note' : x.state === 'sealed' ? 'Change the name or note' : 'Change the name, note or folder'} describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={Pencil} aria-label={`Change ${x.fileName}`} onClick={(e) => (e.stopPropagation(), edit(x))} />
          </Tooltip>
        </span>
      )
    }
  ]
}

export interface ClientFilesTabViewProps extends ClientFilesTabReady {
  /** A dialog while one is open on a file (the container draws it from its own hook). */
  dialog?: ReactNode
}

export function ClientFilesTabView(p: ClientFilesTabViewProps): JSX.Element {
  const { files, totalBytes, notice, folderPath, targets, target, setTarget, addFiles, adding, openFile, showInFolder, canOpenFolder, openFolder, openingFolder, dialog } = p
  const columns = fileColumns({ showInFolder, edit: p.edit, tag: p.tag, seal: p.seal, unseal: p.unseal, canUnseal: p.canUnseal, forget: p.forget, canForget: p.canForget })
  return (
    <div className="flex flex-col gap-[var(--gap-section)]">
      {notice && <Notice notice={notice} openSettings={p.openSettings} tryAgain={p.tryAgain} trying={p.trying} makeFolder={p.makeFolder} makingFolder={p.makingFolder} />}
      {p.alreadyFiled.length > 0 && (
        <Banner
          tone="info"
          icon={Copy}
          label="Files that were already filed"
          testId="files-already-filed"
          title={p.alreadyFiled.length === 1 ? 'A file you added was already filed' : `${p.alreadyFiled.length} of the files you added were already filed`}
          body={
            <ul className="flex flex-col">
              {p.alreadyFiled.map((note) => (
                <li key={note.id}>
                  <span className="font-medium text-fg">{note.name}</span>: {note.words}
                </li>
              ))}
            </ul>
          }
          onDismiss={p.dismissAlreadyFiled}
        />
      )}
      <GlassCard
        title="Files"
        subtitle={
          !files.length ? 'Plain files in the client’s folder, which File Explorer and Finder can open too' : p.search.trim() ? `${p.shown} of ${plural(files.length, 'file')}` : `${plural(files.length, 'file')} · ${formatBytes(totalBytes)}`
        }
        padding="sm"
        actions={
          <>
            <GlassButton size="sm" variant="ghost" icon={FolderOpen} loading={openingFolder} disabled={!canOpenFolder} onClick={openFolder} data-testid="files-open-folder">
              Open the folder
            </GlassButton>
            <Select size="sm" aria-label="Where new files go" value={target} options={targets} onChange={setTarget} className="w-64" />
            <WriteButton size="sm" variant="primary" icon={FolderPlus} loading={adding} onClick={addFiles} data-testid="files-add">
              Add files
            </WriteButton>
          </>
        }
        footer={folderPath ? <p className="truncate text-xs text-fg-muted">Folder: {folderPath}</p> : undefined}
      >
        {files.length === 0 ? (
          <div className="px-2 py-2">
            <QuietEmpty icon={FileText} title="No files yet" body={NO_FILES} />
          </div>
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2" data-print="hide">
              <SearchInput label="Search this client’s files" placeholder="Name, tag or note" value={p.search} onChange={p.setSearch} size="sm" className="w-full sm:w-72" />
              <Segmented size="sm" label="Group the files" value={p.grouping} onChange={p.setGrouping} options={p.groupings} />
            </div>
            {p.groups.length === 0 && p.missing.length === 0 ? (
              <div className="px-2 py-2">
                <QuietEmpty icon={FileSearch} title="No files match" body={`No file of this client’s has “${p.search.trim()}” in its name, its note or a tag.`} />
              </div>
            ) : (
              <div className="flex flex-col gap-5">
                {p.groups.map((group) => (
                  <section key={group.key} aria-label={group.title || undefined}>
                    {group.title && (
                      <h4 className="mb-1 text-[13px] font-semibold text-fg">
                        {group.title} <span className="font-normal text-fg-muted">· {plural(group.files.length, 'file')}</span>
                      </h4>
                    )}
                    <GlassTable
                      caption={group.title ? `Files: ${group.title}` : 'Files'}
                      columns={columns}
                      rows={group.files}
                      rowKey={(x) => x.id}
                      onRowClick={openFile}
                      rowLabel={(x) => `Open ${x.fileName}`}
                      sort={p.sort}
                      onSortChange={p.setSort}
                      selectedKeys={p.ticked}
                      onSelectionChange={p.setTicked}
                      dense
                    />
                  </section>
                ))}
                {p.missing.length > 0 && (
                  <section aria-label={MISSING_FROM_FOLDER}>
                    <h4 className="mb-1 text-[13px] font-semibold text-fg">
                      {MISSING_FROM_FOLDER} <span className="font-normal text-fg-muted">· {plural(p.missing.length, 'file')}</span>
                    </h4>
                    <GlassTable
                      caption={`Files: ${MISSING_FROM_FOLDER}`}
                      columns={columns}
                      rows={p.missing}
                      rowKey={(x) => x.id}
                      onRowClick={openFile}
                      rowLabel={(x) => `Open ${x.fileName}`}
                      sort={p.sort}
                      onSortChange={p.setSort}
                      selectedKeys={p.ticked}
                      onSelectionChange={p.setTicked}
                      dense
                    />
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </GlassCard>
      {p.tickedFiles.length > 0 && (
        <BulkBar label="Ticked files">
          <span className="text-sm font-medium text-fg">{plural(p.tickedFiles.length, 'file')} ticked</span>
          <GlassButton size="sm" icon={Tags} onClick={() => p.tag(p.tickedFiles)}>
            Tags…
          </GlassButton>
          <GlassButton size="sm" icon={FolderInput} onClick={() => p.move(p.tickedFiles)}>
            Move…
          </GlassButton>
          {p.tickedFiles.some((file) => file.state === 'present') && (
            <GlassButton size="sm" icon={Lock} onClick={() => p.seal(p.tickedFiles)}>
              Seal…
            </GlassButton>
          )}
          {p.canUnseal && p.tickedFiles.some((file) => file.state === 'sealed') && (
            <GlassButton size="sm" icon={LockOpen} onClick={() => p.unseal(p.tickedFiles)}>
              Unseal…
            </GlassButton>
          )}
          <GlassButton size="sm" variant="ghost" icon={X} className="ml-auto" onClick={p.untickAll}>
            Untick all
          </GlassButton>
        </BulkBar>
      )}
      {dialog}
    </div>
  )
}
