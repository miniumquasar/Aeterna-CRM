/**
 * The move dialog for many files, drawn: which of the files can't be moved
 * and why, the folder they go to (their own client's, or another client's),
 * and afterwards any file that stayed where it was or took a number. Visual
 * only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows
 * and does comes from useMoveDialog(). Owned by the files domain.
 */
import { Checkbox, Field, GlassButton, GlassModal, Select } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import type { MoveDialogState } from './useMoveDialog'

export type MoveDialogViewProps = MoveDialogState

const TITLE = 'Move files'

/** Files by name, each with a sentence under it: why it stays, or what it is now called. */
function Named({ label, rows }: { label: string; rows: Array<{ id: number; name: string; words: string }> }): JSX.Element {
  return (
    <ul className="flex max-h-56 flex-col gap-2 overflow-y-auto pr-1" aria-label={label}>
      {rows.map((row) => (
        <li key={row.id} className="min-w-0">
          <span className="block truncate text-sm font-medium text-fg" title={row.name}>
            {row.name}
          </span>
          <span className="block text-[13px] leading-5 text-fg-muted">{row.words}</span>
        </li>
      ))}
    </ul>
  )
}

/** The files that lie in no folder, said before anything is sent. */
function LeftOut({ p }: { p: MoveDialogState }): JSX.Element | null {
  if (p.leftOut.length === 0) return null
  const all = p.movable + p.leftOut.length
  return (
    <div className="flex flex-col gap-2" data-testid="move-left-out">
      <p className="text-[13px] leading-5 text-fg">
        {p.movable === 0
          ? p.leftOut.length === 1
            ? 'This file can’t be moved:'
            : `None of these ${all} files can be moved:`
          : `${p.movable} of these ${all} files will be moved. ${p.leftOut.length === 1 ? 'This one stays' : `These ${p.leftOut.length} stay`} as ${p.leftOut.length === 1 ? 'it is' : 'they are'}:`}
      </p>
      <Named label="Files that can’t be moved" rows={p.leftOut.map((file) => ({ id: file.id, name: file.name, words: file.why }))} />
    </div>
  )
}

const done = (onClose: () => void): JSX.Element => (
  <GlassButton variant="primary" onClick={onClose} data-autofocus>
    Done
  </GlassButton>
)

export function MoveDialogView(p: MoveDialogViewProps): JSX.Element {
  if (p.outcome) {
    const { outcome } = p
    return (
      <GlassModal open onClose={p.onClose} title={TITLE} description={outcome.summary} footer={done(p.onClose)}>
        <div className="flex flex-col gap-4">
          {outcome.stayed.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-[13px] leading-5 text-fg">{outcome.stayed.length === 1 ? 'This file is where it was:' : `These ${outcome.stayed.length} files are where they were:`}</p>
              <Named label="Files that were not moved" rows={outcome.stayed.map((file) => ({ id: file.id, name: file.name, words: file.reason }))} />
            </div>
          )}
          {outcome.renamed.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-[13px] leading-5 text-fg">
                {outcome.renamed.length === 1 ? 'A file of this name was already there, so this one took a number:' : `Files of these names were already there, so these ${outcome.renamed.length} took a number:`}
              </p>
              <Named label="Files that took a number" rows={outcome.renamed.map((file) => ({ id: file.id, name: file.was, words: `Now ${file.now}` }))} />
            </div>
          )}
        </div>
      </GlassModal>
    )
  }
  if (p.movable === 0) {
    return (
      <GlassModal open onClose={p.onClose} title={TITLE} description={p.what} footer={done(p.onClose)}>
        <LeftOut p={p} />
      </GlassModal>
    )
  }
  return (
    <FormDialog open onClose={p.onClose} title={TITLE} description={p.what} saveLabel={p.movable === 1 ? 'Move the file' : `Move ${plural(p.movable, 'file')}`} saving={p.moving} onSave={p.move} problem={p.problem} what="move files">
      <LeftOut p={p} />
      <Checkbox checked={p.toAnother} onChange={p.setToAnother} label="Move to another client" description="For files that were put in the wrong client’s folder. Both clients’ histories record the move." />
      {p.toAnother && <ClientPicker label="Client to move them to" value={p.other} onChange={p.setOther} excludeId={p.clientId} error={p.errors.clientId ?? null} />}
      {(!p.toAnother || p.other) && (
        <Field label={p.toAnother ? 'Folder there' : 'Folder'} required hint={p.readingFolders ? 'Reading that client’s folders…' : undefined} error={p.errors.subFolder ?? null}>
          <Select value={p.folder} options={p.folders.map((name) => ({ value: name, label: name }))} onChange={p.setFolder} placeholder="Choose a folder…" disabled={p.readingFolders} data-autofocus={p.toAnother ? undefined : true} />
        </Field>
      )}
    </FormDialog>
  )
}
