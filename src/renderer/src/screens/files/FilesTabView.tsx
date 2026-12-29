/**
 * The Files list across clients, drawn: the search, the two days and the
 * filters (tag, type of file, state); the files, each with its client
 * first, then what the client's own tab says of a file (name with its state,
 * its note and its tags, folder, size, modified, added); the pages; and the
 * bar for the ticked files (Tags and Seal). Above it, in words with its one
 * step, whatever stands between this PC and the client folders. A row opens
 * its file; its two buttons show the file in its folder and go to its
 * client's files. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useFilesTab(). Owned by the
 * files domain.
 */
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, FileText, FolderOpen, Lock, SearchX, Tags, X } from 'lucide-react'
import type { ClientFileState, FileKind } from '@shared/domain/files'
import { DateInput, EmptyState, FormProblem, GlassButton, GlassTable, LoadProblem, Reference, SearchInput, Select, Tooltip, type Column } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'
import { BulkBar } from '@renderer/screens/work/kit'
import { fileDataColumns, FilesNoticeBanner } from './filesKit'
import type { FilesTabState, FoundRow } from './useFilesTab'

const NO_FILES = 'Files are added on a client’s record, under Files, or put in a client’s folder with File Explorer or Finder: the next scan lists them here.'

export interface FilesTabViewProps extends FilesTabState {
  /** The tag picker or the seal dialog while one is open on the ticked files (the container draws it). */
  dialog?: ReactNode
}

export function FilesTabView({ dialog, ...s }: FilesTabViewProps): JSX.Element {
  const { pagination } = s
  const filtered = s.tagId !== null || s.kind !== null || s.fileState !== null || s.from !== null || s.to !== null

  const columns: Array<Column<FoundRow>> = [
    {
      id: 'client',
      header: 'Client',
      width: '11rem',
      sortValue: s.orderValue,
      cell: (x) => (
        <span className="block max-w-[10rem]">
          <span className="block truncate font-medium text-fg" title={x.client.name}>
            {x.client.name}
          </span>
          <Reference className="text-xs text-fg-muted">{x.client.code}</Reference>
        </span>
      )
    },
    ...fileDataColumns<FoundRow>(s.orderValue),
    {
      id: 'actions',
      header: '',
      // No wider than its buttons.
      width: '1%',
      align: 'end',
      cell: (x) => (
        <span className="flex justify-end gap-0.5" data-print="hide">
          <Tooltip content="Show in its folder" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={ExternalLink} aria-label={`Show ${x.fileName} in its folder`} disabled={x.state === 'missing'} onClick={(e) => (e.stopPropagation(), s.showInFolder(x))} />
          </Tooltip>
          <Tooltip content="This client’s files" describe={false}>
            <GlassButton size="sm" variant="ghost" iconOnly icon={FolderOpen} aria-label={`Go to ${x.client.name}’s files`} onClick={(e) => (e.stopPropagation(), s.openClient(x))} />
          </Tooltip>
        </span>
      )
    }
  ]

  const empty = s.narrowed ? (
    <EmptyState
      size="sm"
      icon={SearchX}
      title="No files match"
      body={`Nothing matches${s.query ? ` “${s.query}”` : ''}${filtered ? ' with these filters' : ''}.`}
      action={<GlassButton onClick={s.clear}>Clear the search and filters</GlassButton>}
    />
  ) : (
    <EmptyState size="sm" icon={FileText} title="No files yet" body={NO_FILES} />
  )

  return (
    <div className="flex flex-col gap-4">
      {s.notice && <FilesNoticeBanner notice={s.notice} everyClient openSettings={s.openSettings} tryAgain={s.tryAgain} trying={s.trying} />}

      <div className="flex flex-col gap-3" data-print="hide">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[16rem] flex-1">
            <SearchInput value={s.search} onChange={s.setSearch} label="Search every client’s files" placeholder="Name or note" />
          </div>
          <span className="flex items-center gap-2 text-[13px] text-fg-muted">
            <span>Modified from</span>
            <DateInput aria-label="Modified from" value={s.from} onChange={s.setFrom} max={s.to ?? undefined} className="w-40" />
            <span>to</span>
            <DateInput aria-label="Modified to" value={s.to} onChange={s.setTo} min={s.from ?? undefined} className="w-40" />
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select size="sm" aria-label="Tag" value={s.tagId === null ? '' : String(s.tagId)} placeholder="Any tag" options={s.tagOptions} onChange={(v) => s.setTag(v ? Number(v) : null)} className="w-56" />
          <Select size="sm" aria-label="Type of file" value={s.kind ?? ''} placeholder="Any type" options={s.kindOptions} onChange={(v) => s.setKind((v || null) as FileKind | null)} className="w-40" />
          <Select size="sm" aria-label="State of the file" value={s.fileState ?? ''} placeholder="Any state" options={s.stateOptions} onChange={(v) => s.setFileState((v || null) as ClientFileState | null)} className="w-40" />
          {s.narrowed && (
            <GlassButton size="sm" variant="ghost" icon={X} onClick={s.clear}>
              Clear the search and filters
            </GlassButton>
          )}
        </div>
        <FormProblem spaced={false}>{s.daysProblem}</FormProblem>
      </div>

      {s.problem ? (
        <LoadProblem title="The files couldn’t be loaded" error={s.problem.error} onRetry={s.problem.retry} retrying={s.problem.retrying} />
      ) : (
        <div>
          <GlassTable
            caption="Files"
            columns={columns}
            rows={s.rows}
            rowKey={(x) => x.id}
            onRowClick={s.openFile}
            rowLabel={(x) => `Open ${x.fileName}`}
            sort={s.tableSort}
            onSortChange={s.onSort}
            selectedKeys={s.ticked}
            onSelectionChange={s.setTicked}
            loading={s.loading}
            empty={empty}
          />

          {pagination && (
            <nav aria-label="Pages of files" className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[13px] text-fg-muted" data-print="hide">
              <span className="tabular">
                {formatCount(pagination.from)}–{formatCount(pagination.to)} of {plural(s.total, 'file')}
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <GlassButton size="sm" variant="ghost" icon={ChevronLeft} disabled={pagination.page <= 1} onClick={s.previousPage}>
                  Previous
                </GlassButton>
                <span className="tabular">
                  Page {formatCount(pagination.page)} of {formatCount(pagination.pages)}
                </span>
                <GlassButton size="sm" variant="ghost" icon={ChevronRight} iconPosition="end" disabled={pagination.page >= pagination.pages} onClick={s.nextPage}>
                  Next
                </GlassButton>
              </span>
            </nav>
          )}
        </div>
      )}

      {s.tickedFiles.length > 0 && (
        <BulkBar label="Ticked files">
          <span className="text-sm font-medium text-fg">{plural(s.tickedFiles.length, 'file')} ticked</span>
          <GlassButton size="sm" icon={Tags} onClick={() => s.tag(s.tickedFiles)}>
            Tags…
          </GlassButton>
          {s.tickedFiles.some((file) => file.state === 'present') && (
            <GlassButton size="sm" icon={Lock} onClick={() => s.seal(s.tickedFiles)}>
              Seal…
            </GlassButton>
          )}
          <GlassButton size="sm" variant="ghost" icon={X} className="ml-auto" onClick={s.untickAll}>
            Untick all
          </GlassButton>
        </BulkBar>
      )}
      {dialog}
    </div>
  )
}
