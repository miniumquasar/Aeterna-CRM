/**
 * The client's files that go with an email, drawn (block 11D, 08 §7.4): those
 * that are attached, each with the way to leave it out, and the client's
 * files to choose from. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useAttachedFiles(). Owned by
 * the comms domain.
 */
import { Files, LockKeyhole, Paperclip, X } from 'lucide-react'
import type { ClientFile } from '@shared/contracts/files'
import { MOST_EMAIL_FILES } from '@shared/domain/comms'
import { formatInstant } from '@shared/domain/dates'
import { formatBytes } from '@renderer/components/system/format'
import { Checkbox, GlassButton, GlassPanel, LoadProblem, Loading, SearchInput } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import type { AttachedFiles } from './useAttachedFiles'

/** Where a file lies, and how large it is. */
const whereWords = (file: ClientFile): string =>
  [file.state === 'sealed' ? 'Sealed' : file.folder || 'At the top', formatBytes(file.sizeBytes), file.modifiedAt ? formatInstant(file.modifiedAt, { time: false }) : null].filter(Boolean).join(' · ')

export function AttachedFilesView({ how, files, leaveOut, total, tooMuch, choosing, openList, closeList }: AttachedFiles): JSX.Element {
  if (how === 'refused') return <p className="text-xs text-fg-muted">Files can’t go with an email this way. To send them from here, choose the SMTP server in Settings → Email.</p>
  return (
    <div className="flex flex-col gap-2" role="group" aria-label="Files with it">
      {!choosing && (
        <div>
          <GlassButton size="sm" icon={Paperclip} onClick={openList} data-testid="compose-files">
            {files.length > 0 ? 'Choose more files' : 'Attach the client’s files'}
          </GlassButton>
        </div>
      )}
      {choosing && (
        <GlassPanel tone="sunken" padding="sm" aria-label="The client’s files" data-testid="compose-file-list">
          <div className="flex items-center gap-2">
            <SearchInput className="flex-1" size="sm" label="Find a file" value={choosing.search} onChange={choosing.setSearch} placeholder="Part of its name or folder" />
            <GlassButton size="sm" variant="ghost" onClick={closeList}>
              Close
            </GlassButton>
          </div>
          {choosing.loading ? (
            <Loading size="sm" label="Loading the client’s files…" />
          ) : choosing.problem ? (
            <LoadProblem size="sm" title="The client’s files couldn’t be loaded" {...choosing.problem} onRetry={choosing.problem.retry} />
          ) : choosing.found.length === 0 ? (
            <QuietEmpty icon={Files} title={choosing.search ? 'No file matches' : 'No files yet'} body={choosing.search ? 'Try part of its name, or its folder.' : 'Add files on the client’s Files tab first.'} />
          ) : (
            <ul className="hairline mt-2 flex max-h-56 flex-col divide-y overflow-y-auto">
              {choosing.found.map((file) => (
                <li key={file.id} className="py-1.5">
                  <Checkbox checked={choosing.isChosen(file)} disabled={choosing.full && !choosing.isChosen(file)} onChange={() => choosing.toggle(file)} label={file.fileName} description={whereWords(file)} />
                </li>
              ))}
            </ul>
          )}
          {choosing.more > 0 && <p className="mt-2 text-xs text-fg-muted">{plural(choosing.more, 'more file')}. Type part of a name to find the others.</p>}
          {choosing.full && <p className="mt-2 text-xs text-fg-muted">{MOST_EMAIL_FILES} files is as many as one email takes.</p>}
        </GlassPanel>
      )}
      {files.length > 0 && (
        <>
          <ul className="hairline flex flex-col divide-y" aria-label="Attached">
            {files.map((file) => (
              <li key={file.id} className="flex items-center justify-between gap-2 py-1.5">
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-fg">
                  {file.state === 'sealed' && <LockKeyhole size={13} aria-label="Sealed" className="shrink-0 text-fg-muted" />}
                  <span className="truncate">{file.fileName}</span>
                </span>
                <span className="text-xs text-fg-muted">{formatBytes(file.sizeBytes)}</span>
                <GlassButton size="sm" variant="ghost" iconOnly icon={X} aria-label={`Leave out ${file.fileName}`} onClick={() => leaveOut(file)} />
              </li>
            ))}
          </ul>
          {tooMuch ? (
            <p className="text-xs text-danger" role="alert">
              {tooMuch}
            </p>
          ) : (
            <p className="text-xs text-fg-muted">
              {how === 'dragged' ? 'The mail app can’t be handed files, so they are shown in a window: drag them into the email it opens.' : `${plural(files.length, 'file')}, ${total}.`}
              {files.some((file) => file.state === 'sealed') && ' A sealed file goes as an ordinary copy, which whoever gets it can open.'}
            </p>
          )}
        </>
      )}
    </div>
  )
}
