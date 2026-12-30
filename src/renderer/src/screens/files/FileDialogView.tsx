/**
 * The file dialog, drawn: the file's name, its note and the folder it is
 * in, with Move to another client for a file that is in the folder; a
 * missing file has only its note, and a sealed one its name, its note and
 * what it is stored under, with a partner's Delete.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useFileDialog(). Owned by the files domain.
 */
import { Checkbox, Field, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { FormDialog } from '@renderer/screens/clients/kit/ui'
import { STAYS, type FileDialogState } from './useFileDialog'

export type FileDialogViewProps = FileDialogState

export function FileDialogView(p: FileDialogViewProps): JSX.Element {
  const { file, can, errors } = p
  const here = file.folder || 'the top of the folder'
  const options = [...(p.toAnother ? [] : [{ value: STAYS, label: `Where it is: ${here}` }]), ...p.folders.filter((name) => p.toAnother || name !== file.folder).map((name) => ({ value: name, label: name }))]
  return (
    <FormDialog open onClose={p.onClose} title="File" description={file.fileName} saveLabel="Save" saving={p.saving} onSave={p.save} problem={p.problem} onRemove={p.remove} removeLabel="Delete the file" removing={p.removing} what="change files">
      {can.rename ? (
        <Field
          label="File name"
          required
          hint={file.state === 'sealed' ? 'A sealed file is kept encrypted in the app. Keep its ending (.pdf, .docx…) so it still opens.' : 'The file is renamed in the client’s folder too. It keeps its ending (.pdf, .docx…).'}
          error={errors.fileName ?? null}
        >
          <TextInput value={p.fileName} onChange={(e) => p.setFileName(e.target.value)} data-autofocus />
        </Field>
      ) : (
        <p className="text-[13px] leading-5 text-fg-muted" data-testid="file-dialog-missing">
          This file is missing from the client’s folder, so it can’t be renamed or moved until it is found again. Its note can still be changed.
        </p>
      )}
      <Field label="Note" optional error={errors.note ?? null}>
        <TextArea value={p.note} rows={3} maxLength={2000} onChange={(e) => p.setNote(e.target.value)} data-autofocus={can.rename ? undefined : true} />
      </Field>
      {p.category !== null && (
        <Field label="Stored under" hint="The category the sealed document is filed under in the app." error={errors.category ?? null}>
          <Select value={p.category} options={p.categories} onChange={p.setCategory} />
        </Field>
      )}
      {can.move && (
        <>
          <Checkbox checked={p.toAnother} onChange={p.setToAnother} label="Move to another client" description="For a file that was put in the wrong client’s folder. Both clients’ histories record the move." />
          {p.toAnother && <ClientPicker label="Client to move it to" value={p.other} onChange={p.setOther} excludeId={p.clientId} error={errors.clientId ?? null} />}
          {(!p.toAnother || p.other) && (
            <Field label={p.toAnother ? 'Folder there' : 'Folder'} hint={p.readingFolders ? 'Reading that client’s folders…' : undefined} error={errors.subFolder ?? null}>
              <Select value={p.folder} options={options} onChange={p.setFolder} disabled={p.readingFolders} />
            </Field>
          )}
        </>
      )}
    </FormDialog>
  )
}
