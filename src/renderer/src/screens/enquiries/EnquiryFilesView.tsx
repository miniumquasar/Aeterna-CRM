/**
 * The files in an enquiry's folder, drawn: the list in the columns the
 * client's own Files tab has; Open the folder, where new files go, Paste and
 * Add files; files dropped on the card; and, in words with its one step,
 * whatever stands between this PC and the client folders. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useEnquiryFiles(). Owned by the intake domain.
 */
import { ClipboardPaste, ExternalLink, FileText, FolderOpen, FolderPlus } from 'lucide-react'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { GlassButton, GlassCard, GlassTable, Loading, LoadProblem, Select, Tooltip, type Column } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import { fileDataColumns, FilesNoticeBanner } from '@renderer/screens/files/filesKit'
import { ENQUIRY_SUB_FOLDERS, type EnquiryFileRow, type EnquiryFilesState } from './useEnquiryFiles'

const TARGETS = ENQUIRY_SUB_FOLDERS.map((name) => ({ value: name, label: name }))

export function EnquiryFilesView(s: EnquiryFilesState): JSX.Element {
  const columns: Array<Column<EnquiryFileRow>> = [
    ...fileDataColumns<EnquiryFileRow>(),
    {
      id: 'actions',
      header: '',
      // No wider than its button.
      width: '1%',
      align: 'end',
      cell: (x) => (
        <Tooltip content="Show in its folder" describe={false}>
          <GlassButton size="sm" variant="ghost" iconOnly icon={ExternalLink} aria-label={`Show ${x.fileName} in its folder`} disabled={x.state === 'missing'} onClick={(e) => (e.stopPropagation(), s.showInFolder(x))} data-print="hide" />
        </Tooltip>
      )
    }
  ]
  return (
    <div className="relative flex flex-col gap-4" {...s.dropArea}>
      {s.dropWords !== null && (
        <div className="pointer-events-none absolute -inset-2 z-20 rounded-2xl border-2 border-dashed border-accent-text bg-accent-soft" data-testid="enquiry-drop-area">
          <p className="glass-raised sticky top-4 mx-auto -mt-5 w-fit rounded-xl px-4 py-2.5 text-sm font-semibold text-fg shadow-lg">{s.dropWords}</p>
        </div>
      )}
      {s.notice && <FilesNoticeBanner notice={s.notice} everyClient openSettings={s.openSettings} tryAgain={s.tryAgain} trying={s.trying} />}
      <GlassCard
        title="Files"
        subtitle={s.files && s.files.length > 0 ? plural(s.files.length, 'file') : 'Plain files in a folder of their own, which File Explorer and Finder can open too'}
        padding="sm"
        actions={
          <>
            <GlassButton size="sm" variant="ghost" icon={FolderOpen} loading={s.openingFolder} disabled={!s.canOpenFolder} onClick={s.openFolder} data-testid="enquiry-open-folder">
              Open the folder
            </GlassButton>
            {s.canAdd && (
              <>
                <Select size="sm" aria-label="Where new files go" value={s.subFolder} options={TARGETS} onChange={s.setSubFolder} className="w-32" />
                <Tooltip content="A picture, or a file you copied: paste files one at a time" describe>
                  <WriteButton size="sm" icon={ClipboardPaste} loading={s.pasting} onClick={s.paste} data-testid="enquiry-paste">
                    Paste
                  </WriteButton>
                </Tooltip>
                <WriteButton size="sm" icon={FolderPlus} loading={s.adding} onClick={s.addFiles} data-testid="enquiry-add-files">
                  Add files
                </WriteButton>
              </>
            )}
          </>
        }
        footer={<p className="text-xs text-fg-muted">Tags, notes and sealing come when they are a client.</p>}
      >
        {s.problem ? (
          <LoadProblem size="sm" title="The files couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
        ) : s.files === null ? (
          <Loading size="sm" label="Loading the files…" />
        ) : s.files.length === 0 ? (
          <QuietEmpty icon={FileText} title="No files yet" body={s.canAdd ? 'Choose files, drop them here or paste them. What is put in the folder with File Explorer or Finder is listed at the next scan.' : 'Nothing was kept in its folder.'} />
        ) : (
          <GlassTable caption="Files" columns={columns} rows={s.files} rowKey={(x) => x.id} onRowClick={s.openFile} rowLabel={(x) => `Open ${x.fileName}`} initialSort={{ columnId: 'added', direction: 'desc' }} dense />
        )}
      </GlassCard>
    </div>
  )
}
