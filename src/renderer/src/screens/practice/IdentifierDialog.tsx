/**
 * One reference, the practice's own or a client's: the kind (by category),
 * the value checked as it is typed with the catalogue's own rule for that
 * kind (a gentle note, never a refusal), who issued it, what it relates to,
 * the dates the kind asks for, whether it is still in use, and notes.
 * Owned by the references domain.
 */
import { useId, useMemo, useState } from 'react'
import type { ClientIdentifier, PracticeIdentifier } from '@shared/contracts/references'
import { IDENTIFIER_STATUSES, IDENTIFIER_STATUS_LABELS, type IdentifierStatus } from '@shared/contracts/references'
import { REFERENCE_CATEGORY_LABELS, type ReferenceCategory, type ReferenceKind } from '@shared/domain/references'
import { checkReferenceType, dateLabelFor, referenceTypeOf, referenceTypesFor } from '@shared/domain/reference-types'
import { DateInput, Field, GlassButton, GlassModal, Segmented, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation } from '@renderer/lib/api'
import { ReferenceField } from '@renderer/screens/clients/kit/fields'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Problem, REFERENCE_QUERIES } from './kit'

export type IdentifierDialogProps =
  | { scope: 'practice'; identifier: PracticeIdentifier | null; onClose: () => void }
  | { scope: 'client'; clientId: number; clientName: string; identifier: ClientIdentifier | null; onClose: () => void }

const STATUS_OPTIONS = IDENTIFIER_STATUSES.map((s) => ({ value: s, label: IDENTIFIER_STATUS_LABELS[s] }))

export function IdentifierDialog(props: IdentifierDialogProps): JSX.Element {
  const { scope, identifier: existing, onClose } = props
  const kinds = useMemo(() => referenceTypesFor(scope), [scope])
  const categories = useMemo(() => [...new Set(kinds.map((k) => k.category))] as ReferenceCategory[], [kinds])
  const [category, setCategory] = useState<ReferenceCategory>(existing ? (referenceTypeOf(existing.kind)?.category ?? categories[0]) : categories[0])
  const [kindKey, setKindKey] = useState<string>(existing?.kind ?? kinds.find((k) => k.category === categories[0])?.key ?? '')
  const kind: ReferenceKind | undefined = referenceTypeOf(kindKey)
  const [value, setValue] = useState(existing?.value ?? '')
  const [issuer, setIssuer] = useState(existing?.issuer ?? '')
  const [context, setContext] = useState(existing?.context ?? '')
  const [issuedOn, setIssuedOn] = useState<string | null>(existing?.issuedOn ?? null)
  const [renewalDue, setRenewalDue] = useState<string | null>(scope === 'practice' && existing ? (existing as PracticeIdentifier).renewalDue : null)
  const [validTo, setValidTo] = useState<string | null>(existing?.validTo ?? null)
  const [status, setStatus] = useState<IdentifierStatus>(scope === 'client' && existing ? (existing as ClientIdentifier).status : 'active')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const confirm = useConfirm()
  const savePractice = useApiMutation('practice.saveIdentifier', { invalidates: REFERENCE_QUERIES })
  const saveClient = useApiMutation('references.saveIdentifier', { invalidates: REFERENCE_QUERIES })
  const removePractice = useApiMutation('practice.removeIdentifier', { invalidates: REFERENCE_QUERIES })
  const removeClient = useApiMutation('references.removeIdentifier', { invalidates: REFERENCE_QUERIES })
  const saving = savePractice.isPending || saveClient.isPending
  const removing = removePractice.isPending || removeClient.isPending

  const kindOptions = kinds.filter((k) => k.category === category).map((k) => ({ value: k.key, label: k.label }))
  const chooseCategory = (c: ReferenceCategory): void => {
    setCategory(c)
    setKindKey(kinds.find((k) => k.category === c)?.key ?? '')
  }
  const dateLabel = kind ? dateLabelFor(kind) : null
  const clear = (field: string): void => {
    setErrors((e) => {
      if (!(field in e)) return e
      const n = { ...e }
      delete n[field]
      return n
    })
    setProblem(null)
  }
  const onError = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }
  const done = (note: string | null): void => {
    toast.success(existing ? 'Reference saved' : 'Reference added', { description: note ?? undefined })
    onClose()
  }

  const submit = (): void => {
    if (!kind) {
      setErrors({ kind: 'Choose what kind of reference this is.' })
      return
    }
    if (!value.trim()) {
      setErrors({ value: `Enter the ${kind.label}.` })
      return
    }
    const common = {
      value,
      issuer: issuer.trim() || null,
      context: context.trim() || null,
      issuedOn: dateLabel === 'Issued on' || scope === 'client' ? issuedOn : null,
      validTo: dateLabel === 'Valid until' || scope === 'client' ? validTo : null,
      notes: notes.trim() || null
    }
    if (scope === 'practice') {
      const values = { ...common, kind: kind.key, renewalDue: dateLabel === 'Renewal due' ? renewalDue : null }
      savePractice.mutate(existing ? { id: existing.id, values } : { values }, { onSuccess: (r) => done(r.note), onError })
    } else {
      const values = { ...common, kind: kind.key, status, clientId: props.clientId }
      saveClient.mutate(existing ? { id: existing.id, values } : { values }, { onSuccess: (r) => done(r.note), onError })
    }
  }

  const remove = async (): Promise<void> => {
    if (!existing) return
    const ok = await confirm({ title: `Remove this ${kind?.label ?? 'reference'}?`, body: 'It leaves the file. Anything that referred to it stays as it is.', confirmLabel: 'Remove reference', tone: 'danger' })
    if (!ok) return
    const after = { onSuccess: () => void (toast.success('Reference removed'), onClose()), onError: (err: unknown) => setProblem(refusedField(err).message) }
    if (scope === 'practice') removePractice.mutate({ id: existing.id }, after)
    else removeClient.mutate({ id: existing.id }, after)
  }

  return (
    <GlassModal
      open
      onClose={saving ? () => undefined : onClose}
      title={existing ? `Edit ${existing.kindLabel}` : scope === 'practice' ? 'Add one of the practice’s references' : `Add a reference for ${props.clientName}`}
      description={kind?.note ?? (scope === 'practice' ? 'The firm’s own identifiers, with the dates their renewals fall due.' : 'A reference beyond the client record: customs, pensions, property, penalties, insolvency and anything else HMRC or others know this client by.')}
      size="lg"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      footer={
        <>
          {existing && (
            <GlassButton variant="ghost" className="mr-auto text-danger" onClick={() => void remove()} loading={removing} disabled={saving}>
              Remove
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={saving} aria-describedby={problem ? problemId : undefined} data-testid="identifier-save">
            {existing ? 'Save reference' : 'Add reference'}
          </WriteButton>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="change references" />
        {!existing && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Group">
              <Select value={category} onChange={chooseCategory} options={categories.map((c) => ({ value: c, label: REFERENCE_CATEGORY_LABELS[c] }))} autoFocus />
            </Field>
            <Field label="Kind of reference" error={errors.kind ?? null} hint={kind ? `Issued by ${kind.issuer}` : undefined}>
              <Select
                value={kindKey}
                onChange={(k) => {
                  setKindKey(k)
                  clear('kind')
                }}
                options={kindOptions}
              />
            </Field>
          </div>
        )}
        {kind && (
          <ReferenceField
            label={kind.label}
            value={value}
            onChange={(v) => {
              setValue(v)
              clear('value')
            }}
            check={(raw) => checkReferenceType(kind.key, raw)}
            shape={`${kind.format}${kind.example ? `, for example ${kind.example}` : ''}`}
            error={errors.value ?? null}
            optional={false}
            autoFocus={!!existing}
          />
        )}
        {kind && (kind.context || kind.askIssuer) && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {kind.context && (
              <Field label={kind.context} error={errors.context ?? null} optional>
                <TextInput
                  value={context}
                  onChange={(e) => {
                    setContext(e.target.value)
                    clear('context')
                  }}
                />
              </Field>
            )}
            {kind.askIssuer && (
              <Field label={kind.issuer === 'Other' ? 'Who issued it' : kind.issuer} error={errors.issuer ?? null} optional>
                <TextInput
                  value={issuer}
                  onChange={(e) => {
                    setIssuer(e.target.value)
                    clear('issuer')
                  }}
                />
              </Field>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {(dateLabel === 'Issued on' || scope === 'client') && (
            <Field label={dateLabel === 'Valid until' ? 'Checked on' : 'Issued on'} error={errors.issuedOn ?? null} optional>
              <DateInput
                value={issuedOn}
                onChange={(v) => {
                  setIssuedOn(v)
                  clear('issuedOn')
                }}
              />
            </Field>
          )}
          {dateLabel === 'Renewal due' && (
            <Field label="Renewal due" hint="Managers and partners are reminded from 60 days before." error={errors.renewalDue ?? null} optional>
              <DateInput
                value={renewalDue}
                onChange={(v) => {
                  setRenewalDue(v)
                  clear('renewalDue')
                }}
              />
            </Field>
          )}
          {(dateLabel === 'Valid until' || scope === 'client') && (
            <Field label="Valid until" hint={dateLabel === 'Valid until' ? 'For example the ID document’s expiry' : undefined} error={errors.validTo ?? null} optional>
              <DateInput
                value={validTo}
                onChange={(v) => {
                  setValidTo(v)
                  clear('validTo')
                }}
              />
            </Field>
          )}
        </div>
        {scope === 'client' && (
          <Field label="Still in use">
            <Segmented label="Still in use" value={status} onChange={setStatus} options={STATUS_OPTIONS} size="sm" />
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
