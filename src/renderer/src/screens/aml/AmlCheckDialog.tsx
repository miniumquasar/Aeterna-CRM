/**
 * One AML check: recording customer due diligence, a periodic review or a
 * triggered review, or editing one. The risk level sets the review date;
 * high risk (or a PEP or sanctions match) needs enhanced due diligence
 * done, with what was done, before it saves; the ID document number is
 * sealed and never comes back to the form. Partners delete, once the
 * retention period has passed. Owned by the aml domain.
 */
import { useId, useState, type FormEvent } from 'react'
import { ShieldAlert, Trash2, TriangleAlert } from 'lucide-react'
import type {
  AmlCheck,
  AmlCheckKind,
  CddOutcome,
  IdEvidenceType,
  PepOutcome,
  RiskLevel,
  SanctionsOutcome,
  VerificationMethod
} from '@shared/contracts/aml'
import {
  AML_CHECK_KINDS,
  AML_CHECK_KIND_HINTS,
  AML_CHECK_KIND_LABELS,
  CDD_OUTCOMES,
  CDD_OUTCOME_LABELS,
  ID_EVIDENCE_EXPIRES,
  ID_EVIDENCE_LABELS,
  ID_EVIDENCE_TYPES,
  PEP_OUTCOMES,
  PEP_OUTCOME_LABELS,
  REVIEW_MONTHS_BY_RISK,
  RISK_LEVELS,
  RISK_LEVEL_LABELS,
  SANCTIONS_OUTCOMES,
  SANCTIONS_OUTCOME_LABELS,
  SCREENING_NEEDS_EDD,
  VERIFICATION_METHODS,
  VERIFICATION_METHOD_LABELS,
  reviewDateFor
} from '@shared/domain/aml'
import { todayInLondon } from '@shared/domain/dates'
import { Checkbox, DateInput, Field, GlassButton, GlassModal, GlassPanel, Reference, Segmented, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { ClientPicker, PersonSelect } from '@renderer/screens/clients/kit/fields'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { AML_QUERIES, SealedIdNumber } from './kit'

export interface AmlCheckDialogProps {
  /** The check to edit, or null for a new one. */
  check: AmlCheck | null
  /** A new check for this client (from the client file or a list row). */
  client?: { id: number; name: string; code: string } | null
  /** What a new check starts as (a review for a client already checked). */
  defaultKind?: AmlCheckKind
  onClose: () => void
}

type Picked = { id: number; name: string; code: string } | null

const KIND_OPTIONS = AML_CHECK_KINDS.map((k) => ({ value: k, label: AML_CHECK_KIND_LABELS[k] }))
const RISK_OPTIONS = RISK_LEVELS.map((r) => ({ value: r, label: `${RISK_LEVEL_LABELS[r]} · review in ${REVIEW_MONTHS_BY_RISK[r]} months` }))
const ID_OPTIONS = ID_EVIDENCE_TYPES.map((t) => ({ value: t, label: ID_EVIDENCE_LABELS[t] }))
const METHOD_OPTIONS = VERIFICATION_METHODS.map((m) => ({ value: m, label: VERIFICATION_METHOD_LABELS[m] }))
const PEP_OPTIONS = PEP_OUTCOMES.map((o) => ({ value: o, label: PEP_OUTCOME_LABELS[o] }))
const SANCTIONS_OPTIONS = SANCTIONS_OUTCOMES.map((o) => ({ value: o, label: SANCTIONS_OUTCOME_LABELS[o] }))
const OUTCOME_OPTIONS = CDD_OUTCOMES.map((o) => ({ value: o, label: CDD_OUTCOME_LABELS[o] }))
const MASKED = '•••• •••• ••'

function SectionTitle({ children }: { children: string }): JSX.Element {
  return <h3 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-muted">{children}</h3>
}

export function AmlCheckDialog({ check: c, client: given, defaultKind, onClose }: AmlCheckDialogProps): JSX.Element {
  const today = todayInLondon()
  const [client, setClient] = useState<Picked>(c ? { id: c.client.id, name: c.client.name, code: c.client.code } : (given ?? null))
  const [kind, setKind] = useState<AmlCheckKind>(c?.kind ?? defaultKind ?? 'cdd')
  const [checkedOn, setCheckedOn] = useState<string | null>(c?.checkedOn ?? today)
  const [risk, setRisk] = useState<RiskLevel>(c?.riskLevel ?? 'low')
  const [riskReasons, setRiskReasons] = useState(c?.riskReasons ?? '')
  const [eddDone, setEddDone] = useState(c?.eddDone ?? false)
  const [eddNotes, setEddNotes] = useState(c?.eddNotes ?? '')
  const [sourceOfFunds, setSourceOfFunds] = useState(c?.sourceOfFunds ?? '')
  const [sourceOfWealth, setSourceOfWealth] = useState(c?.sourceOfWealth ?? '')
  const [idType, setIdType] = useState<IdEvidenceType | ''>(c?.idType ?? '')
  /** undefined keeps the sealed number held; null removes it; text replaces it. */
  const [idNumber, setIdNumber] = useState<string | null | undefined>(c?.idNumber.set ? undefined : '')
  const [idExpiresOn, setIdExpiresOn] = useState<string | null>(c?.idExpiresOn ?? null)
  const [method, setMethod] = useState<VerificationMethod | ''>(c?.verificationMethod ?? '')
  const [electronicRef, setElectronicRef] = useState(c?.electronicCheckRef ?? '')
  const [pep, setPep] = useState<PepOutcome>(c?.pepOutcome ?? 'not_checked')
  const [sanctions, setSanctions] = useState<SanctionsOutcome>(c?.sanctionsOutcome ?? 'not_checked')
  const [outcome, setOutcome] = useState<CddOutcome>(c?.outcome ?? 'verified')
  const usual = checkedOn ? reviewDateFor(checkedOn, risk) : null
  const [reviewOverride, setReviewOverride] = useState<string | null>(c && usual !== c.reviewDueOn ? c.reviewDueOn : null)
  const [notes, setNotes] = useState(c?.notes ?? '')
  const [checkedById, setCheckedById] = useState<number | null>(c?.checkedBy?.id ?? null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const confirm = useConfirm()
  const people = useApiQuery('people.directory', undefined)
  const save = useApiMutation('aml.save', { invalidates: AML_QUERIES })
  const remove = useApiMutation('aml.delete', { invalidates: AML_QUERIES })
  const eddRequired = risk === 'high' || SCREENING_NEEDS_EDD(pep, sanctions)
  const idExpires = idType !== '' && ID_EVIDENCE_EXPIRES.has(idType)
  const reviewDueOn = reviewOverride ?? usual

  const clear = (field: string): void => {
    setErrors((e) => {
      if (!(field in e)) return e
      const n = { ...e }
      delete n[field]
      return n
    })
    setProblem(null)
  }

  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault()
    if (!c && !client) {
      setErrors({ clientId: 'Choose the client the check is for.' })
      return
    }
    if (!checkedOn) {
      setErrors({ checkedOn: 'Enter the date of the check.' })
      return
    }
    const values = {
      kind,
      checkedOn,
      riskLevel: risk,
      riskReasons: riskReasons.trim() || null,
      eddDone,
      eddNotes: eddNotes.trim() || null,
      sourceOfFunds: sourceOfFunds.trim() || null,
      sourceOfWealth: sourceOfWealth.trim() || null,
      idType: idType || null,
      ...(idNumber === undefined ? {} : { idNumber: idNumber === null ? null : idNumber.trim() || null }),
      idExpiresOn: idExpires ? idExpiresOn : null,
      verificationMethod: method || null,
      electronicCheckRef: electronicRef.trim() || null,
      pepOutcome: pep,
      sanctionsOutcome: sanctions,
      outcome,
      reviewDueOn: reviewOverride,
      notes: notes.trim() || null,
      checkedById
    }
    const req = c ? { id: c.id, values } : { values: { ...values, clientId: client!.id } }
    save.mutate(req, {
      onSuccess: (r) => {
        toast.success(c ? 'AML check saved' : `${AML_CHECK_KIND_LABELS[r.check.kind]} recorded for ${r.check.client.name}`, { description: r.note ?? undefined })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const del = async (): Promise<void> => {
    if (!c) return
    const ok = await confirm({
      title: 'Delete this AML check?',
      body: `The ${c.kindLabel.toLowerCase()} of ${c.client.name} made ${formatDate(c.checkedOn)} leaves the file for good. The retention period has passed, so this is allowed.`,
      confirmLabel: 'Delete check',
      tone: 'danger'
    })
    if (!ok) return
    remove.mutate(
      { id: c.id },
      {
        onSuccess: () => {
          toast.success('AML check deleted')
          onClose()
        },
        onError: (err) => setProblem(err.message)
      }
    )
  }

  return (
    <GlassModal
      open
      onClose={save.isPending ? () => undefined : onClose}
      title={c ? `${c.kindLabel} for ${c.client.name}` : kind === 'cdd' ? 'Record customer due diligence' : 'Record a review'}
      description={c ? `Checked ${formatDate(c.checkedOn)}${c.checkedBy ? ` by ${c.checkedBy.name}` : ''}` : AML_CHECK_KIND_HINTS[kind]}
      size="xl"
      closeOnBackdrop={false}
      onSubmit={submit}
      footer={
        <>
          {c?.can.delete && (
            <GlassButton variant="ghost" icon={Trash2} className="mr-auto text-danger" onClick={() => void del()} loading={remove.isPending} disabled={save.isPending}>
              Delete
            </GlassButton>
          )}
          <GlassButton variant="ghost" onClick={onClose} disabled={save.isPending}>
            Cancel
          </GlassButton>
          <WriteButton variant="primary" type="submit" loading={save.isPending} aria-describedby={problem ? problemId : undefined} data-testid="aml-save">
            {c ? 'Save check' : 'Record check'}
          </WriteButton>
        </>
      }
    >
      <div className="-mr-2 flex max-h-[calc(100vh-17rem)] flex-col gap-5 overflow-y-auto pr-2 pt-1">
        <ReadOnlyNote what="record AML checks" />
        {!c && !given && (
          <ClientPicker
            label="Client"
            value={client}
            onChange={(v) => {
              setClient(v)
              clear('clientId')
            }}
            error={errors.clientId ?? null}
          />
        )}
        {(c || given) && client && (
          <p className="text-sm text-fg-muted">
            For <span className="font-medium text-fg">{client.name}</span> <Reference>{client.code}</Reference>
          </p>
        )}

        <section className="flex flex-col gap-3" aria-labelledby={`${problemId}-check`}>
          <SectionTitle>The check</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Kind of check" hint={AML_CHECK_KIND_HINTS[kind]} error={errors.kind ?? null}>
              <Select
                value={kind}
                onChange={(k) => {
                  setKind(k)
                  clear('kind')
                }}
                options={KIND_OPTIONS}
                autoFocus={!c && !!given}
              />
            </Field>
            <Field label="Date checked" required error={errors.checkedOn ?? null}>
              <DateInput
                value={checkedOn}
                onChange={(v) => {
                  setCheckedOn(v)
                  clear('checkedOn')
                }}
                max={today}
              />
            </Field>
            <PersonSelect label="Checked by" value={checkedById} onChange={setCheckedById} people={people.data ?? []} emptyLabel="Me" error={errors.checkedById ?? null} />
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle>Risk</SectionTitle>
          <Field label="Risk level" hint="Sets when the next review falls due." error={errors.riskLevel ?? null}>
            <Segmented
              label="Risk level"
              value={risk}
              onChange={(r) => {
                setRisk(r)
                clear('riskLevel')
                clear('eddDone')
              }}
              options={RISK_OPTIONS}
              size="sm"
              fullWidth
            />
          </Field>
          <Field label="Why that level" optional error={errors.riskReasons ?? null}>
            <TextArea value={riskReasons} onChange={(e) => setRiskReasons(e.target.value)} rows={2} maxLength={2000} placeholder="The client’s business, where they are, how they were introduced, anything unusual." />
          </Field>
        </section>

        <GlassPanel as="section" tone={eddRequired ? 'warning' : 'sunken'} padding="sm" className="flex flex-col gap-3" aria-label="Enhanced due diligence">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionTitle>Enhanced due diligence</SectionTitle>
            {eddRequired && (
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-warning">
                <ShieldAlert size={14} aria-hidden /> Required before this check can be saved
              </span>
            )}
          </div>
          <Checkbox
            checked={eddDone}
            onChange={(v) => {
              setEddDone(v)
              clear('eddDone')
            }}
            label="Enhanced due diligence done"
            description={eddRequired ? 'High risk, a politically exposed person or a sanctions match: extra evidence, senior approval, and the source of funds and wealth.' : 'Only needed for high-risk clients.'}
          />
          {errors.eddDone && (
            <p role="alert" className="text-[13px] leading-5 text-danger">
              {errors.eddDone}
            </p>
          )}
          <Field label="What was done" optional={!eddRequired} required={eddRequired} error={errors.eddNotes ?? null}>
            <TextArea value={eddNotes} onChange={(e) => {
              setEddNotes(e.target.value)
              clear('eddNotes')
            }} rows={2} maxLength={2000} placeholder="Extra identity evidence, senior manager approval, independent sources checked." />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Source of funds" optional error={errors.sourceOfFunds ?? null}>
              <TextInput value={sourceOfFunds} onChange={(e) => setSourceOfFunds(e.target.value)} maxLength={2000} placeholder="Where the money for this work comes from" />
            </Field>
            <Field label="Source of wealth" optional error={errors.sourceOfWealth ?? null}>
              <TextInput value={sourceOfWealth} onChange={(e) => setSourceOfWealth(e.target.value)} maxLength={2000} placeholder="How the client’s wealth was built up" />
            </Field>
          </div>
        </GlassPanel>

        <section className="flex flex-col gap-3">
          <SectionTitle>ID evidence</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Kind of evidence" optional error={errors.idType ?? null}>
              <Select
                value={idType}
                placeholder="None recorded"
                onChange={(t) => {
                  setIdType(t)
                  clear('idType')
                }}
                options={ID_OPTIONS}
              />
            </Field>
            {idNumber === undefined ? (
              <Field label="Document number" optional hint="Held sealed; shown only on request, and that is recorded.">
                <div className="flex items-center gap-2">
                  <span className="field-control flex h-9 min-w-0 flex-1 items-center gap-2 rounded-xl px-3 text-sm text-fg-muted">
                    {c ? <SealedIdNumber checkId={c.id} set /> : <Reference>{MASKED}</Reference>}
                  </span>
                  <GlassButton size="sm" onClick={() => setIdNumber('')}>
                    Change
                  </GlassButton>
                  <GlassButton size="sm" variant="ghost" onClick={() => setIdNumber(null)}>
                    Remove
                  </GlassButton>
                </div>
              </Field>
            ) : idNumber === null ? (
              <Field label="Document number" optional hint="It will be removed when you save.">
                <div className="flex items-center gap-2">
                  <span className="field-control flex h-9 flex-1 items-center rounded-xl px-3 text-sm text-fg-subtle line-through">
                    <Reference>{MASKED}</Reference>
                  </span>
                  <GlassButton size="sm" variant="ghost" onClick={() => setIdNumber(undefined)}>
                    Keep it
                  </GlassButton>
                </div>
              </Field>
            ) : (
              <Field label="Document number" optional hint="Sealed when saved; shown only on request, and that is recorded." error={errors.idNumber ?? null}>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <TextInput
                      value={idNumber}
                      onChange={(e) => {
                        setIdNumber(e.target.value)
                        clear('idNumber')
                      }}
                      className="ref-figures"
                      maxLength={60}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </div>
                  {c?.idNumber.set && (
                    <GlassButton size="sm" variant="ghost" onClick={() => setIdNumber(undefined)}>
                      Keep the one held
                    </GlassButton>
                  )}
                </div>
              </Field>
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {idExpires && (
              <Field label="Expires on" optional error={errors.idExpiresOn ?? null}>
                <DateInput
                  value={idExpiresOn}
                  onChange={(v) => {
                    setIdExpiresOn(v)
                    clear('idExpiresOn')
                  }}
                />
              </Field>
            )}
            <Field label="How it was verified" optional error={errors.verificationMethod ?? null}>
              <Select value={method} placeholder="Not recorded" onChange={setMethod} options={METHOD_OPTIONS} />
            </Field>
            {!idExpires && (
              <Field label="Electronic check reference" optional error={errors.electronicCheckRef ?? null}>
                <TextInput value={electronicRef} onChange={(e) => setElectronicRef(e.target.value)} className="ref-figures" maxLength={100} autoComplete="off" spellCheck={false} placeholder="The provider’s check or report ID" />
              </Field>
            )}
          </div>
          {idExpires && (
            <Field label="Electronic check reference" optional error={errors.electronicCheckRef ?? null}>
              <TextInput value={electronicRef} onChange={(e) => setElectronicRef(e.target.value)} className="ref-figures" maxLength={100} autoComplete="off" spellCheck={false} placeholder="The provider’s check or report ID" />
            </Field>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle>Screening</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Politically exposed person" error={errors.pepOutcome ?? null}>
              <Select
                value={pep}
                onChange={(v) => {
                  setPep(v)
                  clear('riskLevel')
                }}
                options={PEP_OPTIONS}
              />
            </Field>
            <Field label="Sanctions" error={errors.sanctionsOutcome ?? null}>
              <Select
                value={sanctions}
                onChange={(v) => {
                  setSanctions(v)
                  clear('riskLevel')
                }}
                options={SANCTIONS_OPTIONS}
              />
            </Field>
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <SectionTitle>Outcome</SectionTitle>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Outcome" error={errors.outcome ?? null}>
              <Select
                value={outcome}
                onChange={(v) => {
                  setOutcome(v)
                  clear('outcome')
                }}
                options={OUTCOME_OPTIONS}
              />
            </Field>
            <Field
              label="Next review due"
              hint={reviewOverride ? `The usual date for ${RISK_LEVEL_LABELS[risk].toLowerCase()} risk is ${formatDate(usual)}.` : `${REVIEW_MONTHS_BY_RISK[risk]} months after the check, for ${RISK_LEVEL_LABELS[risk].toLowerCase()} risk.`}
              error={errors.reviewDueOn ?? null}
            >
              <div className="flex items-center gap-2">
                <DateInput
                  value={reviewDueOn}
                  onChange={(v) => {
                    setReviewOverride(v && v !== usual ? v : null)
                    clear('reviewDueOn')
                  }}
                  min={checkedOn ?? undefined}
                  className="flex-1"
                />
                {reviewOverride && (
                  <GlassButton size="sm" variant="ghost" onClick={() => setReviewOverride(null)}>
                    Use the usual date
                  </GlassButton>
                )}
              </div>
            </Field>
          </div>
          <Field label="Notes" optional error={errors.notes ?? null}>
            <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={4000} />
          </Field>
        </section>
      </div>
      {problem && (
        <p id={problemId} role="alert" className="mt-4 flex items-start gap-2 rounded-xl bg-danger-soft px-3 py-2 text-[13px] leading-5 text-danger">
          <TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden />
          {problem}
        </p>
      )}
    </GlassModal>
  )
}
