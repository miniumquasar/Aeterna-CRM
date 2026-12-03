/**
 * Recording a client's permission for the practice to hold their HMRC or
 * GOV.UK sign-in, drawn: the date it was given, how, where the signed
 * authority is filed, what it covers and notes, with Record permission.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useConsentDialog(). Owned by the references
 * domain.
 */
import { useId } from 'react'
import { PERMISSION_EXPLAINED } from '@shared/domain/reference-types'
import { DateInput, Field, GlassButton, GlassModal, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Problem } from './kit'
import type { ConsentDialogState } from './useConsentDialog'

export function ConsentDialogView({
  onClose,
  dismiss,
  description,
  today,
  givenOn,
  changeGivenOn,
  method,
  setMethod,
  methodOptions,
  evidence,
  setEvidence,
  scope,
  setScope,
  notes,
  setNotes,
  errors,
  problem,
  saving,
  save
}: ConsentDialogState): JSX.Element {
  const problemId = useId()
  return (
    <GlassModal
      open
      onClose={dismiss}
      title="Record the client’s permission"
      description={description}
      size="md"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined} data-testid="consent-save">
            Record permission
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="record permission" />
        <p className="text-[13px] leading-5 text-fg-muted">{PERMISSION_EXPLAINED}</p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Given on" required error={errors.givenOn ?? null}>
            <DateInput value={givenOn} max={today} data-autofocus onChange={changeGivenOn} />
          </Field>
          <Field label="How" error={errors.method ?? null}>
            <Select value={method} onChange={setMethod} options={methodOptions} />
          </Field>
        </div>
        <Field label="Where the signed authority is filed" error={errors.evidence ?? null} optional>
          <TextInput value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="For example Documents → Engagement, or the permissions folder" />
        </Field>
        <Field label="What it covers" hint="For example HMRC Government Gateway and Companies House" error={errors.scope ?? null} optional>
          <TextInput value={scope} onChange={(e) => setScope(e.target.value)} />
        </Field>
        <Field label="Notes" error={errors.notes ?? null} optional>
          <TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <Problem id={problemId} message={problem} />
      </div>
    </GlassModal>
  )
}
