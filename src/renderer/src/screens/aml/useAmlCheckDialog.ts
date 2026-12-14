/**
 * One AML check's dialog: state and actions for AmlCheckDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * aml domain.
 *
 * The channels:
 *  - `people.directory`: who can be named as having made the check;
 *  - `aml.save`: a new check (customer due diligence, a periodic review or a
 *    triggered review) for the client given or picked, or the changes to the
 *    one open, with the toast (and main's note on the next review) and the
 *    dialog closed; a refusal on a field goes under it, any other above the
 *    buttons;
 *  - `aml.delete`: the check open, for a partner once the retention period
 *    has passed, asked first, with the toast and the dialog closed.
 *
 * Both changes invalidate through AML_QUERIES. Also here: every field as
 * typed, the review date the risk level gives (reviewDateFor) and one chosen
 * instead, whether enhanced due diligence is needed (high risk, or a
 * screening outcome that calls for it), whether the kind of ID evidence
 * expires, and the sealed ID document number kept, removed or replaced (it
 * never comes back to the form).
 *
 *   const s = useAmlCheckDialog({ check, client, defaultKind, onClose })
 *   <AmlCheckDialogView {...s} />
 */
import { useId, useState, type FormEvent } from 'react'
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
  AML_CHECK_KIND_LABELS,
  ID_EVIDENCE_EXPIRES,
  SCREENING_NEEDS_EDD,
  reviewDateFor
} from '@shared/domain/aml'
import type { DirectoryPerson } from '@shared/contracts/auth'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatDate } from '@renderer/lib/format'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { AML_QUERIES } from './kit'

/** A client, as picked or given. */
export type AmlCheckClient = { id: number; name: string; code: string }

export interface AmlCheckDialogProps {
  /** The check to edit, or null for a new one. */
  check: AmlCheck | null
  /** A new check for this client (from the client file or a list row). */
  client?: AmlCheckClient | null
  /** What a new check starts as (a review for a client already checked). */
  defaultKind?: AmlCheckKind
  onClose: () => void
}

/** What AmlCheckDialogView draws, and what it calls back. */
export interface AmlCheckDialogState {
  /** The check being changed, or null for a new one. */
  check: AmlCheck | null
  today: CivilDate
  /** The client is fixed (the check's own, or the one given), so it is named rather than picked. */
  clientFixed: boolean
  /** The client the check is for: the one picked, given or the check's own. */
  client: AmlCheckClient | null
  onClient: (client: AmlCheckClient | null) => void
  kind: AmlCheckKind
  onKind: (kind: AmlCheckKind) => void
  checkedOn: CivilDate | null
  onCheckedOn: (date: CivilDate | null) => void
  /** Who made the check; null for the person signed in. */
  checkedById: number | null
  onCheckedBy: (id: number | null) => void
  /** The people who can be named as having made the check. */
  people: DirectoryPerson[]
  risk: RiskLevel
  onRisk: (risk: RiskLevel) => void
  riskReasons: string
  onRiskReasons: (text: string) => void
  /** High risk, or a politically exposed person or sanctions match: enhanced due diligence before it saves. */
  eddRequired: boolean
  eddDone: boolean
  onEddDone: (done: boolean) => void
  eddNotes: string
  onEddNotes: (text: string) => void
  sourceOfFunds: string
  onSourceOfFunds: (text: string) => void
  sourceOfWealth: string
  onSourceOfWealth: (text: string) => void
  idType: IdEvidenceType | ''
  onIdType: (type: IdEvidenceType | '') => void
  /** The ID document number: undefined keeps the sealed one held, null removes it, text replaces it. */
  idNumber: string | null | undefined
  /** Type a number in place of the one held (or the first). */
  onIdNumber: (text: string) => void
  /** Start typing a new number in place of the one held. */
  changeIdNumber: () => void
  /** Remove the number held when the check is saved. */
  removeIdNumber: () => void
  /** Keep the number held after all. */
  keepIdNumber: () => void
  /** The kind of ID evidence chosen runs out, so it has an expiry date. */
  idExpires: boolean
  idExpiresOn: CivilDate | null
  onIdExpiresOn: (date: CivilDate | null) => void
  method: VerificationMethod | ''
  onMethod: (method: VerificationMethod | '') => void
  electronicRef: string
  onElectronicRef: (text: string) => void
  pep: PepOutcome
  onPep: (outcome: PepOutcome) => void
  sanctions: SanctionsOutcome
  onSanctions: (outcome: SanctionsOutcome) => void
  outcome: CddOutcome
  onOutcome: (outcome: CddOutcome) => void
  /** The review date the risk level gives from the date checked, once there is one. */
  usual: CivilDate | null
  /** A review date chosen in place of the usual one, or null for the usual one. */
  reviewOverride: CivilDate | null
  /** The review date shown: the one chosen, or the usual one. */
  reviewDueOn: CivilDate | null
  onReviewDueOn: (date: CivilDate | null) => void
  /** Go back to the usual review date. */
  backToUsualDate: () => void
  notes: string
  onNotes: (text: string) => void
  /** The dialog's own checks and main's refusal, by field. */
  errors: Record<string, string>
  /** A refusal that names no field. */
  problem: string | null
  problemId: string
  saving: boolean
  deleting: boolean
  /** Check the form, then save the check. */
  submit: (e: FormEvent<HTMLFormElement>) => void
  /** Ask, then delete the check open. */
  deleteCheck: () => void
  /** Close, unless the check is saving. */
  dismiss: () => void
}

export function useAmlCheckDialog({ check: c, client: given, defaultKind, onClose }: AmlCheckDialogProps): AmlCheckDialogState {
  const today = todayInLondon()
  const [client, setClient] = useState<AmlCheckClient | null>(c ? { id: c.client.id, name: c.client.name, code: c.client.code } : (given ?? null))
  const [kind, setKind] = useState<AmlCheckKind>(c?.kind ?? defaultKind ?? 'cdd')
  const [checkedOn, setCheckedOn] = useState<CivilDate | null>(c?.checkedOn ?? today)
  const [risk, setRisk] = useState<RiskLevel>(c?.riskLevel ?? 'low')
  const [riskReasons, setRiskReasons] = useState(c?.riskReasons ?? '')
  const [eddDone, setEddDone] = useState(c?.eddDone ?? false)
  const [eddNotes, setEddNotes] = useState(c?.eddNotes ?? '')
  const [sourceOfFunds, setSourceOfFunds] = useState(c?.sourceOfFunds ?? '')
  const [sourceOfWealth, setSourceOfWealth] = useState(c?.sourceOfWealth ?? '')
  const [idType, setIdType] = useState<IdEvidenceType | ''>(c?.idType ?? '')
  /** undefined keeps the sealed number held; null removes it; text replaces it. */
  const [idNumber, setIdNumber] = useState<string | null | undefined>(c?.idNumber.set ? undefined : '')
  const [idExpiresOn, setIdExpiresOn] = useState<CivilDate | null>(c?.idExpiresOn ?? null)
  const [method, setMethod] = useState<VerificationMethod | ''>(c?.verificationMethod ?? '')
  const [electronicRef, setElectronicRef] = useState(c?.electronicCheckRef ?? '')
  const [pep, setPep] = useState<PepOutcome>(c?.pepOutcome ?? 'not_checked')
  const [sanctions, setSanctions] = useState<SanctionsOutcome>(c?.sanctionsOutcome ?? 'not_checked')
  const [outcome, setOutcome] = useState<CddOutcome>(c?.outcome ?? 'verified')
  const usual = checkedOn ? reviewDateFor(checkedOn, risk) : null
  const [reviewOverride, setReviewOverride] = useState<CivilDate | null>(c && usual !== c.reviewDueOn ? c.reviewDueOn : null)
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

  return {
    check: c,
    today,
    clientFixed: Boolean(c || given),
    client,
    onClient: (v) => {
      setClient(v)
      clear('clientId')
    },
    kind,
    onKind: (k) => {
      setKind(k)
      clear('kind')
    },
    checkedOn,
    onCheckedOn: (v) => {
      setCheckedOn(v)
      clear('checkedOn')
    },
    checkedById,
    onCheckedBy: setCheckedById,
    people: people.data ?? [],
    risk,
    onRisk: (r) => {
      setRisk(r)
      clear('riskLevel')
      clear('eddDone')
    },
    riskReasons,
    onRiskReasons: setRiskReasons,
    eddRequired,
    eddDone,
    onEddDone: (v) => {
      setEddDone(v)
      clear('eddDone')
    },
    eddNotes,
    onEddNotes: (v) => {
      setEddNotes(v)
      clear('eddNotes')
    },
    sourceOfFunds,
    onSourceOfFunds: setSourceOfFunds,
    sourceOfWealth,
    onSourceOfWealth: setSourceOfWealth,
    idType,
    onIdType: (t) => {
      setIdType(t)
      clear('idType')
    },
    idNumber,
    onIdNumber: (v) => {
      setIdNumber(v)
      clear('idNumber')
    },
    changeIdNumber: () => setIdNumber(''),
    removeIdNumber: () => setIdNumber(null),
    keepIdNumber: () => setIdNumber(undefined),
    idExpires,
    idExpiresOn,
    onIdExpiresOn: (v) => {
      setIdExpiresOn(v)
      clear('idExpiresOn')
    },
    method,
    onMethod: setMethod,
    electronicRef,
    onElectronicRef: setElectronicRef,
    pep,
    onPep: (v) => {
      setPep(v)
      clear('riskLevel')
    },
    sanctions,
    onSanctions: (v) => {
      setSanctions(v)
      clear('riskLevel')
    },
    outcome,
    onOutcome: (v) => {
      setOutcome(v)
      clear('outcome')
    },
    usual,
    reviewOverride,
    reviewDueOn,
    onReviewDueOn: (v) => {
      setReviewOverride(v && v !== usual ? v : null)
      clear('reviewDueOn')
    },
    backToUsualDate: () => setReviewOverride(null),
    notes,
    onNotes: setNotes,
    errors,
    problem,
    problemId,
    saving: save.isPending,
    deleting: remove.isPending,
    submit,
    deleteCheck: () => void del(),
    dismiss: () => {
      if (!save.isPending) onClose()
    }
  }
}
