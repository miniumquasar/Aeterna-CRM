/**
 * Recording a client's permission for the practice to hold their HMRC or
 * GOV.UK sign-in: the date it was given, how, where the signed authority is
 * filed, what it covers and notes. Owned by the references domain.
 */
import { useId, useState } from 'react'
import { CONSENT_METHODS, CONSENT_METHOD_LABELS, PERMISSION_EXPLAINED, type ConsentMethod } from '@shared/domain/reference-types'
import { todayInLondon } from '@shared/domain/dates'
import { DateInput, Field, GlassButton, GlassModal, Select, TextArea, TextInput, toast } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { Problem, REFERENCE_QUERIES, VAULT_QUERIES } from './kit'

const METHOD_OPTIONS = CONSENT_METHODS.map((m) => ({ value: m, label: CONSENT_METHOD_LABELS[m] }))

export function ConsentDialog({ client, onClose }: { client: { id: number; name: string }; onClose: () => void }): JSX.Element {
  const today = todayInLondon()
  const [givenOn, setGivenOn] = useState<string | null>(today)
  const [method, setMethod] = useState<ConsentMethod>('signed_agreement')
  const [evidence, setEvidence] = useState('')
  const [scope, setScope] = useState('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const save = useApiMutation('vault.recordConsent', { invalidates: [...REFERENCE_QUERIES, ...VAULT_QUERIES] })
  const clear = (field: string): void => {
    setErrors((e) => {
      const n = { ...e }
      delete n[field]
      return n
    })
    setProblem(null)
  }
  const submit = (): void => {
    if (!givenOn) {
      setErrors({ givenOn: 'Enter the date the client gave permission.' })
      return
    }
    save.mutate(
      { clientId: client.id, givenOn, method, evidence: evidence.trim() || null, scope: scope.trim() || null, notes: notes.trim() || null },
      {
        onSuccess: () => {
          toast.success('Permission recorded', { description: `${client.name}’s government sign-in can now be stored.` })
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field) setErrors({ [f.field]: f.message })
          else setProblem(f.message)
        }
      }
    )
  }
  return (
    <GlassModal
      open
      onClose={save.isPending ? () => undefined : onClose}
      title="Record the client’s permission"
      description={`${client.name} has agreed in writing that the practice may hold their HMRC or GOV.UK sign-in.`}
      size="md"
      closeOnBackdrop={false}
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
      footer={
        <>
          <GlassButton variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={save.isPending} aria-describedby={problem ? problemId : undefined} data-testid="consent-save">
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
            <DateInput
              value={givenOn}
              max={today}
              autoFocus
              onChange={(v) => {
                setGivenOn(v)
                clear('givenOn')
              }}
            />
          </Field>
          <Field label="How" error={errors.method ?? null}>
            <Select value={method} onChange={setMethod} options={METHOD_OPTIONS} />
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
