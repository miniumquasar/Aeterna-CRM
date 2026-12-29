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
import { ClipboardPaste, Copy, Eraser, ExternalLink, FileSearch, FileText, FolderInput, FolderOpen, FolderPlus, Lock, LockOpen, Pencil, Tags, X } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Banner } from '@renderer/components/system/Banner'
import { formatBytes } from '@renderer/components/system/format'
import { GlassButton, GlassCard, GlassTable, SearchInput, Segmented, Select, Tooltip, type Column } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { BulkBar } from '@renderer/screens/work/kit'
import { fileDataColumns, FilesNoticeBanner } from './filesKit'
import type { ClientFilesTabReady, FileRow } from './useClientFilesTab'

const MISSING_FROM_FOLDER = 'Missing from the folder'

const NO_FILES =
  'Add the engagement letter, signed accounts and anything else worth keeping: choose files, drop them here or paste them. ' +
  'Files put in the client’s folder with File Explorer or Finder are listed at the next scan. An identity document is added sealed, so it stays encrypted in the app.'

type RowActions = Pick<ClientFilesTabReady, 'showInFolder' | 'edit' | 'tag' | 'seal' | 'unseal' | 'canUnseal' | 'forget' | 'canForget'>

/** The table's columns, with each row's Show in folder, Tags, Seal or Unseal (Forget, for a partner, on a missing file), and Change. */
function fileColumns({ showInFolder, edit, tag, seal, unseal, canUnseal, forget, canForget }: RowActions): Array<Column<FileRow>> {
  return [
    ...fileDataColumns<FileRow>(),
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
    <div className="relative flex flex-col gap-[var(--gap-section)]" data-files-tab {...p.dropArea}>
      {p.dropWords !== null && (
        // Over the whole tab, and never in the way of what is under the pointer; the words sit on its top edge, and stay in sight while the page scrolls.
        <div className="pointer-events-none absolute -inset-2 z-20 rounded-2xl border-2 border-dashed border-accent-text bg-accent-soft" data-testid="files-drop-area">
          <p className="glass-raised sticky top-4 mx-auto -mt-5 w-fit rounded-xl px-4 py-2.5 text-sm font-semibold text-fg shadow-lg">{p.dropWords}</p>
        </div>
      )}
      {notice && <FilesNoticeBanner notice={notice} openSettings={p.openSettings} tryAgain={p.tryAgain} trying={p.trying} makeFolder={p.makeFolder} makingFolder={p.makingFolder} />}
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
            {/* The icon alone in a narrow window, so the count of files beside the buttons keeps its one line. */}
            <Tooltip content={folderPath ? `Open the folder: ${folderPath}` : 'Open the folder'} describe={false}>
              <GlassButton size="sm" variant="ghost" icon={FolderOpen} aria-label="Open the folder" loading={openingFolder} disabled={!canOpenFolder} onClick={openFolder} data-testid="files-open-folder">
                <span className="hidden xl:inline">Open the folder</span>
              </GlassButton>
            </Tooltip>
            <Select size="sm" aria-label="Where new files go" value={target} options={targets} onChange={setTarget} className="w-64" />
            <Tooltip content="A picture, or a file you copied: paste files one at a time" describe>
              <WriteButton size="sm" icon={ClipboardPaste} loading={p.pasting} onClick={p.paste} data-testid="files-paste">
                Paste
              </WriteButton>
            </Tooltip>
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
                  <section key={group.key} aria-label={group.title || undefined} data-group={group.key}>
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
