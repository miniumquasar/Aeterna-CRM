/**
 * One reference, the practice's own or a client's, drawn: the group and kind
 * for a new one, the value with its gentle check, the context and who issued
 * it when the kind asks for them, the dates the kind asks for, whether a
 * client's reference is still in use, and notes, with Remove for one being
 * changed. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useIdentifierDialog(). Owned by
 * the references domain.
 */
import { useId } from 'react'
import { DateInput, Field, GlassButton, GlassModal, Segmented, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { ReferenceField } from '@renderer/screens/clients/kit/fields'
import { Problem } from './kit'
import type { IdentifierDialogState } from './useIdentifierDialog'

export function IdentifierDialogView({
  onClose,
  dismiss,
  title,
  description,
  editing,
  category,
  categoryOptions,
  chooseCategory,
  kindKey,
  kindOptions,
  chooseKind,
  kindHint,
  valueBox,
  value,
  changeValue,
  contextLabel,
  context,
  changeContext,
  issuerLabel,
  issuer,
  changeIssuer,
  showIssuedOn,
  issuedOnLabel,
  issuedOn,
  changeIssuedOn,
  showRenewalDue,
  renewalDue,
  changeRenewalDue,
  showValidTo,
  validToHint,
  validTo,
  changeValidTo,
  showStatus,
  status,
  setStatus,
  statusOptions,
  notes,
  setNotes,
  errors,
  problem,
  saveLabel,
  saving,
  save,
  removing,
  remove
}: IdentifierDialogState): JSX.Element {
  const problemId = useId()
  return (
    <GlassModal
      open
      onClose={dismiss}
      title={title}
      description={description}
      size="lg"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      footer={
        <>
          {editing && (
            <GlassButton variant="ghost" className="mr-auto text-danger" onClick={remove} loading={removing} disabled={saving}>
              Remove
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined} data-testid="identifier-save">
            {saveLabel}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="change references" />
        {!editing && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Group">
              <Select value={category} onChange={chooseCategory} options={categoryOptions} data-autofocus />
            </Field>
            <Field label="Kind of reference" error={errors.kind ?? null} hint={kindHint}>
              <Select value={kindKey} onChange={chooseKind} options={kindOptions} />
            </Field>
          </div>
        )}
        {valueBox && (
          <ReferenceField label={valueBox.label} value={value} onChange={changeValue} check={valueBox.check} shape={valueBox.shape} error={errors.value ?? null} optional={false} firstFocus={editing} />
        )}
        {(contextLabel || issuerLabel) && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {contextLabel && (
              <Field label={contextLabel} error={errors.context ?? null} optional>
                <TextInput value={context} onChange={(e) => changeContext(e.target.value)} />
              </Field>
            )}
            {issuerLabel && (
              <Field label={issuerLabel} error={errors.issuer ?? null} optional>
                <TextInput value={issuer} onChange={(e) => changeIssuer(e.target.value)} />
              </Field>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {showIssuedOn && (
            <Field label={issuedOnLabel} error={errors.issuedOn ?? null} optional>
              <DateInput value={issuedOn} onChange={changeIssuedOn} />
            </Field>
          )}
          {showRenewalDue && (
            <Field label="Renewal due" hint="Managers and partners are reminded from 60 days before." error={errors.renewalDue ?? null} optional>
              <DateInput value={renewalDue} onChange={changeRenewalDue} />
            </Field>
          )}
          {showValidTo && (
            <Field label="Valid until" hint={validToHint} error={errors.validTo ?? null} optional>
              <DateInput value={validTo} onChange={changeValidTo} />
            </Field>
          )}
        </div>
        {showStatus && (
          <Field label="Still in use">
            <Segmented label="Still in use" value={status} onChange={setStatus} options={statusOptions} size="sm" />
          </Field>
        )}
        <Field label="Notes" error={errors.notes ?? null} optional>
          <TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Problem id={problemId} message={problem} />
      </div>
    </GlassModal>
  )
}
