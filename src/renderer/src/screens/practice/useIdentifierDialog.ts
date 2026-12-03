/**
 * One reference, the practice's own or a client's: state and actions for
 * IdentifierDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the references domain.
 *
 * useIdentifierDialog() holds the form: the group and kind (offered for the
 * scope from the catalogue, chosen only for a new reference), the value
 * checked as it is typed with the catalogue's own rule for that kind (a
 * gentle note, never a refusal), the context and who issued it when the kind
 * asks for them, the dates the kind asks for (a client's reference always
 * takes Issued on, or Checked on, and Valid until), whether a client's
 * reference is still in use, and notes; the dialog's own checks and the
 * fields a refusal sends the person to. Save runs `practice.saveIdentifier`
 * or `references.saveIdentifier`, and Remove, after asking first,
 * `practice.removeIdentifier` or `references.removeIdentifier`, each
 * invalidating through REFERENCE_QUERIES, with the same toasts.
 *
 *   <IdentifierDialogView {...useIdentifierDialog(props)} />
 */
import { useMemo, useState } from 'react'
import type { ClientIdentifier, PracticeIdentifier } from '@shared/contracts/references'
import { IDENTIFIER_STATUSES, IDENTIFIER_STATUS_LABELS, type IdentifierStatus } from '@shared/contracts/references'
import type { CivilDate } from '@shared/domain/dates'
import { REFERENCE_CATEGORY_LABELS, type ReferenceCategory, type ReferenceKind, type ReferenceResult } from '@shared/domain/references'
import { checkReferenceType, dateLabelFor, referenceTypeOf, referenceTypesFor } from '@shared/domain/reference-types'
import type { SegmentedOption, SelectOption } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { REFERENCE_QUERIES } from './kit'

export type IdentifierDialogProps =
  | { scope: 'practice'; identifier: PracticeIdentifier | null; onClose: () => void }
  | { scope: 'client'; clientId: number; clientName: string; identifier: ClientIdentifier | null; onClose: () => void }

const STATUS_OPTIONS: ReadonlyArray<SegmentedOption<IdentifierStatus>> = IDENTIFIER_STATUSES.map((s) => ({ value: s, label: IDENTIFIER_STATUS_LABELS[s] }))

/** The value's box, once a kind is chosen. */
export interface IdentifierValueBox {
  label: string
  /** The shape, with an example when the kind has one. */
  shape: string
  /** The catalogue's own check for the kind. */
  check: (raw: string) => ReferenceResult
}

export interface IdentifierDialogState {
  /** Cancel. */
  onClose: () => void
  /** Closing the dialog, which waits while a save runs. */
  dismiss: () => void
  title: string
  description: string
  /** A reference being changed keeps its group and kind. */
  editing: boolean
  category: ReferenceCategory
  categoryOptions: ReadonlyArray<SelectOption<ReferenceCategory>>
  /** Choose a group, starting at its first kind. */
  chooseCategory: (category: ReferenceCategory) => void
  kindKey: string
  kindOptions: ReadonlyArray<SelectOption<string>>
  chooseKind: (key: string) => void
  /** Who issues the kind chosen. */
  kindHint: string | undefined
  /** The value's box, or null until a kind is chosen. */
  valueBox: IdentifierValueBox | null
  value: string
  changeValue: (value: string) => void
  /** The context box's label, when the kind only means something alongside it. */
  contextLabel: string | null
  context: string
  changeContext: (text: string) => void
  /** The issuer box's label, when the kind asks who issued it. */
  issuerLabel: string | null
  issuer: string
  changeIssuer: (text: string) => void
  showIssuedOn: boolean
  /** Issued on, or Checked on for a kind that is valid until a date. */
  issuedOnLabel: string
  issuedOn: CivilDate | null
  changeIssuedOn: (on: CivilDate | null) => void
  showRenewalDue: boolean
  renewalDue: CivilDate | null
  changeRenewalDue: (on: CivilDate | null) => void
  showValidTo: boolean
  validToHint: string | undefined
  validTo: CivilDate | null
  changeValidTo: (on: CivilDate | null) => void
  /** A client's reference says whether it is still in use. */
  showStatus: boolean
  status: IdentifierStatus
  setStatus: (status: IdentifierStatus) => void
  statusOptions: ReadonlyArray<SegmentedOption<IdentifierStatus>>
  notes: string
  setNotes: (text: string) => void
  /** The dialog's checks and the refusals that name a field, by field. */
  errors: Readonly<Record<string, string>>
  /** A refusal that names no field. */
  problem: string | null
  saveLabel: string
  saving: boolean
  save: () => void
  removing: boolean
  /** Remove, after asking first. */
  remove: () => void
}

export function useIdentifierDialog(props: IdentifierDialogProps): IdentifierDialogState {
  const { scope, identifier: existing, onClose } = props
  const kinds = useMemo(() => referenceTypesFor(scope), [scope])
  const categories = useMemo(() => [...new Set(kinds.map((k) => k.category))] as ReferenceCategory[], [kinds])
  const [category, setCategory] = useState<ReferenceCategory>(existing ? (referenceTypeOf(existing.kind)?.category ?? categories[0]) : categories[0])
  const [kindKey, setKindKey] = useState<string>(existing?.kind ?? kinds.find((k) => k.category === categories[0])?.key ?? '')
  const kind: ReferenceKind | undefined = referenceTypeOf(kindKey)
  const [value, setValue] = useState(existing?.value ?? '')
  const [issuer, setIssuer] = useState(existing?.issuer ?? '')
  const [context, setContext] = useState(existing?.context ?? '')
  const [issuedOn, setIssuedOn] = useState<CivilDate | null>(existing?.issuedOn ?? null)
  const [renewalDue, setRenewalDue] = useState<CivilDate | null>(scope === 'practice' && existing ? (existing as PracticeIdentifier).renewalDue : null)
  const [validTo, setValidTo] = useState<CivilDate | null>(existing?.validTo ?? null)
  const [status, setStatus] = useState<IdentifierStatus>(scope === 'client' && existing ? (existing as ClientIdentifier).status : 'active')
  const [notes, setNotes] = useState(existing?.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const confirm = useConfirm()
  const savePractice = useApiMutation('practice.saveIdentifier', { invalidates: REFERENCE_QUERIES })
  const saveClient = useApiMutation('references.saveIdentifier', { invalidates: REFERENCE_QUERIES })
  const removePractice = useApiMutation('practice.removeIdentifier', { invalidates: REFERENCE_QUERIES })
  const removeClient = useApiMutation('references.removeIdentifier', { invalidates: REFERENCE_QUERIES })
  const saving = savePractice.isPending || saveClient.isPending
  const removing = removePractice.isPending || removeClient.isPending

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

  const save = (): void => {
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

  return {
    onClose,
    dismiss: saving ? () => undefined : onClose,
    title: existing ? `Edit ${existing.kindLabel}` : scope === 'practice' ? 'Add one of the practice’s references' : `Add a reference for ${props.clientName}`,
    description:
      kind?.note ??
      (scope === 'practice' ? 'The firm’s own identifiers, with the dates their renewals fall due.' : 'A reference beyond the client record: customs, pensions, property, penalties, insolvency and anything else HMRC or others know this client by.'),
    editing: !!existing,
    category,
    categoryOptions: categories.map((c) => ({ value: c, label: REFERENCE_CATEGORY_LABELS[c] })),
    chooseCategory: (c) => {
      setCategory(c)
      setKindKey(kinds.find((k) => k.category === c)?.key ?? '')
    },
    kindKey,
    kindOptions: kinds.filter((k) => k.category === category).map((k) => ({ value: k.key, label: k.label })),
    chooseKind: (k) => {
      setKindKey(k)
      clear('kind')
    },
    kindHint: kind ? `Issued by ${kind.issuer}` : undefined,
    valueBox: kind ? { label: kind.label, shape: `${kind.format}${kind.example ? `, for example ${kind.example}` : ''}`, check: (raw) => checkReferenceType(kind.key, raw) } : null,
    value,
    changeValue: (v) => {
      setValue(v)
      clear('value')
    },
    contextLabel: kind?.context || null,
    context,
    changeContext: (text) => {
      setContext(text)
      clear('context')
    },
    issuerLabel: kind?.askIssuer ? (kind.issuer === 'Other' ? 'Who issued it' : kind.issuer) : null,
    issuer,
    changeIssuer: (text) => {
      setIssuer(text)
      clear('issuer')
    },
    showIssuedOn: dateLabel === 'Issued on' || scope === 'client',
    issuedOnLabel: dateLabel === 'Valid until' ? 'Checked on' : 'Issued on',
    issuedOn,
    changeIssuedOn: (on) => {
      setIssuedOn(on)
      clear('issuedOn')
    },
    showRenewalDue: dateLabel === 'Renewal due',
    renewalDue,
    changeRenewalDue: (on) => {
      setRenewalDue(on)
      clear('renewalDue')
    },
    showValidTo: dateLabel === 'Valid until' || scope === 'client',
    validToHint: dateLabel === 'Valid until' ? 'For example the ID document’s expiry' : undefined,
    validTo,
    changeValidTo: (on) => {
      setValidTo(on)
      clear('validTo')
    },
    showStatus: scope === 'client',
    status,
    setStatus,
    statusOptions: STATUS_OPTIONS,
    notes,
    setNotes,
    errors,
    problem,
    saveLabel: existing ? 'Save reference' : 'Add reference',
    saving,
    save,
    removing,
    remove: () => void remove()
  }
}
