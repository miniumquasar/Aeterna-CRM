/**
 * One agent authorisation, opened or new: state and actions for
 * AuthorisationDialogView.tsx, which draws what this returns (03_UI_Spec
 * §7.1, OD-2 strict). Owned by the references domain.
 *
 * useAuthorisationDialog(props) holds:
 *  - the form as typed: the tax service (for a new one, from those the
 *    client's type allows that have no record yet; choosing one clears how
 *    it was asked for), how it was asked for, the status, the six dates, the
 *    notes, and the code typed from the letter;
 *  - which dates are shown (those the status implies, and any already
 *    given) and which ones main fills in with today when they are left out;
 *  - the dialog's own check (a tax service), and main's refusal put by the
 *    field it names, or under the fields; a change to a field clears its
 *    refusal and the problem under the fields;
 *  - `references.saveAuthorisation` (Save authorisation, or Record
 *    authorisation) and `references.removeAuthorisation` (Remove, after
 *    asking), each with its toast and closing the dialog;
 *  - `references.setAuthorisationCode` (Store the code, Clear the code) with
 *    its toast, its refusal put by the code;
 *  - `references.revealAuthorisationCode` for the code HMRC posted, shown
 *    with the look recorded: the code is shown only to a manager or a
 *    partner who entered their password lately (OD-7), so a refusal for want
 *    of it asks for the password and tries once more (`withReauth`); a
 *    question cancelled shows nothing, any other refusal a toast.
 *
 * Every change invalidates through REFERENCE_QUERIES; the look changes
 * nothing, so it invalidates nothing, as before.
 *
 *   const s = useAuthorisationDialog(props)
 *   <AuthorisationDialogView {...s} />
 */
import { useId, useState } from 'react'
import { REAUTH_ACTIONS } from '@shared/domain/auth'
import type { ClientType } from '@shared/contracts/clients'
import type { AgentAuthorisation, VaultStatus } from '@shared/contracts/references'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { AUTHORISATION_METHOD_LABELS, authorisationService, authorisationServicesFor, type AuthorisationMethod, type AuthorisationStatus } from '@shared/domain/reference-types'
import type { SelectOption } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { ReauthCancelled, withReauth } from '@renderer/components/session/reauth'
import { useApiMutation } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { REFERENCE_QUERIES } from './kit'

export interface AuthorisationDialogProps {
  client: { id: number; name: string; type: ClientType }
  authorisation: AgentAuthorisation | null
  /** Services already recorded for the client (each has one row). */
  taken: readonly string[]
  vault: VaultStatus
  onClose: () => void
}

/** The dates an authorisation records, in the order the form shows them. */
export type AuthorisationDateKey = 'requestedOn' | 'codePostedOn' | 'codeReceivedOn' | 'expiresOn' | 'authorisedOn' | 'removedOn'

/** One of the dates, as the form shows it. */
export interface AuthorisationDate {
  /** Shown: the status implies it, or a date is already given. */
  shown: boolean
  value: CivilDate | null
  /** Change the date, clearing its refusal and the problem under the fields. */
  set: (value: CivilDate | null) => void
  /** Left out, main fills it in with today, as the status implies. */
  filledToday: boolean
}

export interface AuthorisationDialogState {
  client: AuthorisationDialogProps['client']
  /** The authorisation opened, or null to record one. */
  authorisation: AgentAuthorisation | null
  vault: VaultStatus
  /** The latest date allowed for a date that has already happened. */
  today: CivilDate
  /** Cancel: close the dialog. */
  onClose: () => void
  /** The modal's own close (Escape, ×): nothing while a save is under way. */
  dismiss: () => void
  /** For a new one, the services the client's type allows that have no record yet; empty when every one has. */
  serviceOptions: SelectOption<string>[]
  serviceKey: string
  /** Choose the service, clearing how it was asked for and the service's refusal. */
  chooseService: (key: string) => void
  /** How it was asked for; '' for not recorded. */
  method: AuthorisationMethod | ''
  /** The ways the service chosen can be asked for. */
  methodOptions: SelectOption<AuthorisationMethod>[]
  chooseMethod: (method: AuthorisationMethod) => void
  status: AuthorisationStatus
  chooseStatus: (status: AuthorisationStatus) => void
  dates: Record<AuthorisationDateKey, AuthorisationDate>
  notes: string
  setNotes: (notes: string) => void
  /** The code typed from the letter. */
  code: string
  setCode: (code: string) => void
  /** Something other than spaces is typed, so Store the code is offered. */
  canStoreCode: boolean
  /** A check or refusal by field (`service`, `method`, `status`, a date's key, `code`, `notes`). */
  errors: Record<string, string>
  /** A refusal that belongs to no field, shown under the fields. */
  problem: string | null
  /** The problem's id, which the save button names while it is shown. */
  problemId: string
  saving: boolean
  /** Save, or Record, once a tax service is chosen; closes the dialog once saved. */
  submit: () => void
  removing: boolean
  /** Remove the record, after asking; closes the dialog once removed. */
  remove: () => void
  /** The code is being stored or cleared. */
  storing: boolean
  /** Store the code as typed, without the spaces around it. */
  storeCode: () => void
  clearCode: () => void
  /** The stored code, with the look recorded (asking for the password again when needed); null when not shown. */
  revealCode: () => Promise<string | null>
}

export function useAuthorisationDialog({ client, authorisation: a, taken, vault, onClose }: AuthorisationDialogProps): AuthorisationDialogState {
  const today = todayInLondon()
  const services = authorisationServicesFor(client.type).filter((s) => a?.service === s.key || !taken.includes(s.key))
  const [serviceKey, setServiceKey] = useState(a?.service ?? services[0]?.key ?? '')
  const service = authorisationService(serviceKey)
  const [method, setMethod] = useState<AuthorisationMethod | ''>(a?.method ?? '')
  const [status, setStatus] = useState<AuthorisationStatus>(a?.status ?? 'requested')
  const [requestedOn, setRequestedOn] = useState<CivilDate | null>(a?.requestedOn ?? null)
  const [codePostedOn, setCodePostedOn] = useState<CivilDate | null>(a?.codePostedOn ?? null)
  const [codeReceivedOn, setCodeReceivedOn] = useState<CivilDate | null>(a?.codeReceivedOn ?? null)
  const [authorisedOn, setAuthorisedOn] = useState<CivilDate | null>(a?.authorisedOn ?? null)
  const [expiresOn, setExpiresOn] = useState<CivilDate | null>(a?.expiresOn ?? null)
  const [removedOn, setRemovedOn] = useState<CivilDate | null>(a?.removedOn ?? null)
  const [notes, setNotes] = useState(a?.notes ?? '')
  const [code, setCode] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const problemId = useId()
  const confirm = useConfirm()
  const save = useApiMutation('references.saveAuthorisation', { invalidates: REFERENCE_QUERIES })
  const removeCall = useApiMutation('references.removeAuthorisation', { invalidates: REFERENCE_QUERIES })
  const setCodeStored = useApiMutation('references.setAuthorisationCode', { invalidates: REFERENCE_QUERIES })
  const look = useApiMutation('references.revealAuthorisationCode')
  const methodOptions = (service?.methods ?? []).map((m) => ({ value: m, label: AUTHORISATION_METHOD_LABELS[m] }))
  const waiting = status === 'requested' || status === 'code_posted'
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
  const date = (field: AuthorisationDateKey, value: CivilDate | null, set: (v: CivilDate | null) => void, shown: boolean, filledToday: boolean): AuthorisationDate => ({
    shown,
    value,
    set: (v) => {
      set(v)
      clear(field)
    },
    filledToday: filledToday && !value
  })

  const submit = (): void => {
    if (!service) {
      setErrors({ service: 'Choose the tax service.' })
      return
    }
    const values = { method: method || null, status, requestedOn, codePostedOn, codeReceivedOn, authorisedOn, expiresOn, removedOn, notes: notes.trim() || null }
    save.mutate(a ? { id: a.id, values } : { values: { ...values, clientId: client.id, service: service.key } }, {
      onSuccess: (r) => {
        toast.success(a ? 'Authorisation saved' : `${r.authorisation.serviceLabel} authorisation recorded`, { description: r.note ?? undefined })
        onClose()
      },
      onError
    })
  }

  const remove = async (): Promise<void> => {
    if (!a) return
    const ok = await confirm({ title: `Remove the ${a.serviceLabel} authorisation record?`, body: 'The record leaves the file; HMRC’s own authorisation is unaffected. Any code stored with it goes too.', confirmLabel: 'Remove record', tone: 'danger' })
    if (!ok) return
    removeCall.mutate({ id: a.id }, { onSuccess: () => void (toast.success('Authorisation record removed'), onClose()), onError: (err) => setProblem(refusedField(err).message) })
  }

  const storeCode = (value: string | null): void => {
    if (!a) return
    setCodeStored.mutate(
      { id: a.id, code: value },
      {
        onSuccess: () => {
          setCode('')
          toast.success(value ? 'Code stored in the vault' : 'Code cleared')
        },
        onError: (err) => setErrors({ code: refusedField(err).message })
      }
    )
  }

  const revealCode = async (): Promise<string | null> => {
    if (!a) return null
    try {
      // The code asks for the password again when it wasn't given lately (OD-7); the question is answered here, not as an error.
      return (await withReauth(() => look.mutateAsync({ id: a.id }), { action: REAUTH_ACTIONS.authorisationCode })).code
    } catch (err) {
      if (!(err instanceof ReauthCancelled)) toast.error('The code couldn’t be shown', { description: err instanceof Error ? err.message : String(err) })
      return null
    }
  }

  return {
    client,
    authorisation: a,
    vault,
    today,
    onClose,
    dismiss: save.isPending ? () => undefined : onClose,
    serviceOptions: services.map((s) => ({ value: s.key, label: s.label })),
    serviceKey,
    chooseService: (k) => {
      setServiceKey(k)
      setMethod('')
      clear('service')
    },
    method,
    methodOptions,
    chooseMethod: (m) => {
      setMethod(m)
      clear('method')
    },
    status,
    chooseStatus: (s) => {
      setStatus(s)
      clear('status')
    },
    dates: {
      requestedOn: date('requestedOn', requestedOn, setRequestedOn, status !== 'not_requested', status === 'requested'),
      codePostedOn: date('codePostedOn', codePostedOn, setCodePostedOn, status === 'code_posted' || !!codePostedOn || method === 'online_code', status === 'code_posted'),
      codeReceivedOn: date('codeReceivedOn', codeReceivedOn, setCodeReceivedOn, !!codePostedOn || status === 'code_posted', false),
      expiresOn: date('expiresOn', expiresOn, setExpiresOn, waiting || !!expiresOn, false),
      authorisedOn: date('authorisedOn', authorisedOn, setAuthorisedOn, status === 'active' || !!authorisedOn, status === 'active'),
      removedOn: date('removedOn', removedOn, setRemovedOn, status === 'removed' || !!removedOn, false)
    },
    notes,
    setNotes,
    code,
    setCode: (v) => {
      setCode(v)
      clear('code')
    },
    canStoreCode: !!code.trim(),
    errors,
    problem,
    problemId,
    saving: save.isPending,
    submit,
    removing: removeCall.isPending,
    remove: () => {
      void remove()
    },
    storing: setCodeStored.isPending,
    storeCode: () => storeCode(code.trim() || null),
    clearCode: () => storeCode(null),
    revealCode
  }
}
