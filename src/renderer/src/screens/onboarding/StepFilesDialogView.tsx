/**
 * The files to put on a step of an onboarding checklist, drawn: a box that
 * finds them, the newest first, each with a tick. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useStepFilesDialog(). Owned by the intake domain.
 */
import { Files } from 'lucide-react'
import { formatInstant } from '@shared/domain/dates'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Checkbox, GlassButton, GlassModal, LoadProblem, Loading, SearchInput } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { QuietEmpty } from '@renderer/screens/clients/kit/ui'
import type { StepFilesDialogState } from './useStepFilesDialog'

/** As many as are drawn before somebody narrows the list. */
const SHOWN = 50

export function StepFilesDialogView({ label, files, loading, problem, search, setSearch, ticked, toggle, put, busy, onClose }: StepFilesDialogState): JSX.Element {
  return (
    <GlassModal
      open
      onClose={busy ? () => undefined : onClose}
      title={`Put files on “${label}”`}
      description="The step is then received. Somebody still has to look at them and mark it as verified."
      closeOnBackdrop={false}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" loading={busy} disabled={ticked.size === 0} onClick={put} data-testid="onboarding-files-save">
            {ticked.size === 0 ? 'Put them on it' : `Put ${plural(ticked.size, 'file')} on it`}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <SearchInput size="sm" label="Find a file" value={search} onChange={setSearch} placeholder="Part of its name or folder" />
        {loading ? (
          <Loading size="sm" label="Loading the client’s files…" />
        ) : problem ? (
          <LoadProblem size="sm" title="The client’s files couldn’t be loaded" error={problem.error} onRetry={problem.retry} retrying={problem.retrying} />
        ) : files.length === 0 ? (
          <QuietEmpty icon={Files} title={search ? 'No file matches' : 'No files to put on it'} body={search ? 'Try part of its name, or its folder.' : 'Add them on the client’s Files tab first.'} />
        ) : (
          <ul className="hairline flex max-h-72 flex-col divide-y overflow-y-auto" aria-label="The client’s files">
            {files.slice(0, SHOWN).map((file) => (
              <li key={file.id} className="py-1.5">
                <Checkbox
                  checked={ticked.has(file.id)}
                  onChange={() => toggle(file.id)}
                  label={file.fileName}
                  description={`${file.state === 'sealed' ? 'Sealed' : file.folder || 'At the top'}, added ${formatInstant(file.addedAt, { time: false })}`}
                />
              </li>
            ))}
          </ul>
        )}
        {files.length > SHOWN && <p className="text-xs text-fg-muted">{plural(files.length - SHOWN, 'more file')}. Type part of a name to find the others.</p>}
      </div>
    </GlassModal>
  )
}
