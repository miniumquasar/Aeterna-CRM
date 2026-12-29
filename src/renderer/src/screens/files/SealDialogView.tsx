/**
 * The seal and unseal dialogs, drawn: the files the action takes and those
 * it can't, with why; one sentence that says what it does to a file; the
 * category a sealed file is stored under, or the folder an unsealed one goes
 * to; and afterwards any file it could not take, any that took a number and
 * any whose plain copy is still in the folder. Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useSealDialog(). Owned by the files domain.
 */
import { Field, GlassModal, Select } from '@renderer/components/ui'
import { plural } from '@renderer/lib/format'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import { DoneButton, NamedFiles } from './NamedFiles'
import type { SealDialogState, SealOutcome } from './useSealDialog'

export type SealDialogViewProps = SealDialogState

/** What sealing does to a file, and what unsealing does: said in every one of these dialogs (02_AppFlow §13.12). */
export const SEAL_SAYS = 'The file is encrypted inside the app and removed from the client’s folder. It then opens only through the app, as a read-only copy.'
export const UNSEAL_SAYS = 'A plain copy is put in the client’s folder, where anyone who can open the folder can read it.'

/** The files the action can't take, said before anything is sent. */
function LeftOut({ p }: { p: SealDialogState }): JSX.Element | null {
  if (p.leftOut.length === 0) return null
  const all = p.taken.length + p.leftOut.length
  const verb = p.mode === 'seal' ? 'sealed' : 'unsealed'
  return (
    <div className="flex flex-col gap-2" data-testid="seal-left-out">
      <p className="text-[13px] leading-5 text-fg">
        {p.taken.length === 0
          ? p.leftOut.length === 1
            ? `This file can’t be ${verb}:`
            : `None of these ${all} files can be ${verb}:`
          : `${p.taken.length} of these ${all} files will be ${verb}. ${p.leftOut.length === 1 ? 'This one stays' : `These ${p.leftOut.length} stay`} as ${p.leftOut.length === 1 ? 'it is' : 'they are'}:`}
      </p>
      <NamedFiles label={`Files that can’t be ${verb}`} rows={p.leftOut} />
    </div>
  )
}

/** One of the lists a finished action leaves, under its sentence. */
function After({ says, label, rows }: { says: string; label: string; rows: SealOutcome['notTaken'] }): JSX.Element | null {
  if (rows.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] leading-5 text-fg">{says}</p>
      <NamedFiles label={label} rows={rows} />
    </div>
  )
}

export function SealDialogView(p: SealDialogViewProps): JSX.Element {
  const sealing = p.mode === 'seal'
  const title = sealing ? 'Seal files' : 'Unseal files'
  const verb = sealing ? 'sealed' : 'unsealed'
  if (p.outcome) {
    const { outcome } = p
    return (
      <GlassModal open onClose={p.onClose} title={title} description={outcome.summary} footer={<DoneButton onClose={p.onClose} />}>
        <div className="flex flex-col gap-4">
          <After
            says={outcome.notTaken.length === 1 ? `This file was not ${verb}:` : `These ${outcome.notTaken.length} files were not ${verb}:`}
            label={`Files that were not ${verb}`}
            rows={outcome.notTaken}
          />
          <After
            says={outcome.renamed.length === 1 ? 'A file of this name was already there, so this one took a number:' : `Files of these names were already there, so these ${outcome.renamed.length} took a number:`}
            label="Files that took a number"
            rows={outcome.renamed}
          />
          <After
            says={outcome.warnings.length === 1 ? 'This file is sealed, but its plain copy is still in the client’s folder:' : `These ${outcome.warnings.length} files are sealed, but their plain copies are still in the client’s folder:`}
            label="Files whose plain copy is still in the folder"
            rows={outcome.warnings}
          />
        </div>
      </GlassModal>
    )
  }
  if (p.taken.length === 0) {
    return (
      <GlassModal open onClose={p.onClose} title={title} description={p.what} footer={<DoneButton onClose={p.onClose} />}>
        <LeftOut p={p} />
      </GlassModal>
    )
  }
  const one = p.taken.length === 1
  const marked = p.taken.some((file) => file.words)
  return (
    <FormDialog
      open
      onClose={p.onClose}
      title={title}
      description={p.what}
      saveLabel={`${sealing ? 'Seal' : 'Unseal'} ${one ? 'the file' : plural(p.taken.length, 'file')}`}
      saving={p.going}
      onSave={p.go}
      problem={p.problem}
      what={sealing ? 'seal files' : 'unseal files'}
    >
      <LeftOut p={p} />
      {/* The files it will act on: named in the dialog's description when there is one, and listed when there are more, or one is an identity document. */}
      {(!one || marked) && (
        <div className="flex flex-col gap-2">
          <p className="text-[13px] leading-5 text-fg">{one ? `To be ${verb}:` : `The ${p.taken.length} to be ${verb}:`}</p>
          <NamedFiles label={sealing ? 'Files to seal' : 'Files to unseal'} rows={p.taken} />
        </div>
      )}
      <p className="text-[13px] leading-5 text-fg" data-testid="seal-says">
        {sealing ? SEAL_SAYS : UNSEAL_SAYS}
      </p>
      {sealing ? (
        <Field label="Stored under" hint="The category the sealed document is filed under in the app.">
          <Select value={p.category} options={p.categories} onChange={p.setCategory} data-autofocus />
        </Field>
      ) : (
        <Field label="Folder" required error={p.folderError}>
          <Select value={p.folder} options={p.folders.map((name) => ({ value: name, label: name }))} onChange={p.setFolder} placeholder="Choose a folder…" data-autofocus />
        </Field>
      )}
    </FormDialog>
  )
}
