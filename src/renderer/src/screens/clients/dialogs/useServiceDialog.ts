/**
 * Adding or changing a service the practice provides the client: state and
 * actions for ServiceDialogView.tsx, which draws what this returns
 * (03_UI_Spec §7.1, OD-2 strict). Owned by the clients domain.
 *
 * useServiceDialog() holds the form: the service chosen (a kind from the
 * catalogue, or the one on file when an older import gave it a key the
 * catalogue doesn't know), how often it is charged (a new service starts with
 * its kind's frequency), the fee in pounds and pence with the money box's own
 * typing problem, what the fee comes to over a year, when it starts and ends,
 * whether it is running, and notes; the dialog's own check (a service must be
 * chosen) and the fields a refusal sends the person to. Save runs
 * `clients.saveService`, and Remove, after asking first,
 * `clients.removeService`, each invalidating through CLIENT_QUERIES, with the
 * same toasts. The kinds, frequencies and the yearly sum come from
 * `@shared/domain/clients`.
 *
 *   <ServiceDialogView {...useServiceDialog(props)} />
 */
import { useState } from 'react'
import type { ClientService, ServiceInput } from '@shared/contracts/clients'
import type { CivilDate } from '@shared/domain/dates'
import { SERVICE_KINDS, annualPence, serviceLabel, type ServiceFrequency } from '@shared/domain/clients'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation } from '@renderer/lib/api'
import { useFormErrors } from '../kit/form'
import { CLIENT_QUERIES } from '../kit/ui'

export interface ServiceDialogProps {
  clientId: number
  /** The service to change, or null to add one. */
  service: ClientService | null
  onClose: () => void
}

/** A message per box: the dialog's own check, the money box's typing problem, or a refusal that named it. */
export interface ServiceDialogErrors {
  service: string | null
  feePence: string | null
  frequency: string | null
  startsOn: string | null
  endsOn: string | null
}

export interface ServiceDialogState {
  /** Cancel (the dialog waits while a save runs). */
  onClose: () => void
  /** A service on file is changed; otherwise one is added. */
  editing: boolean
  /** The service on file's name, for the title. */
  label: string | null
  serviceKey: string
  /** The catalogue's kinds, and the one on file when the catalogue doesn't know its key. */
  serviceOptions: ReadonlyArray<SelectOption<string>>
  /** Choose a service; a new one starts with its kind's frequency. */
  chooseService: (key: string) => void
  frequency: ServiceFrequency
  setFrequency: (frequency: ServiceFrequency) => void
  /** The fee in pence, or null when none is given. */
  fee: number | null
  setFee: (pence: number | null) => void
  /** The money box's typing problem, or null when its text is valid. */
  setFeeProblem: (problem: string | null) => void
  /** What the fee comes to over a year, when it is charged more often than yearly; null otherwise. */
  yearlyPence: number | null
  startsOn: CivilDate | null
  setStartsOn: (on: CivilDate | null) => void
  endsOn: CivilDate | null
  setEndsOn: (on: CivilDate | null) => void
  active: boolean
  setActive: (active: boolean) => void
  notes: string
  setNotes: (text: string) => void
  errors: ServiceDialogErrors
  /** A refusal that names no field. */
  problem: string | null
  saving: boolean
  save: () => void
  removing: boolean
  /** Remove, after asking first; only for a service on file. */
  remove: (() => void) | undefined
}

export function useServiceDialog({ clientId, service, onClose }: ServiceDialogProps): ServiceDialogState {
  const known = SERVICE_KINDS.some((k) => k.key === service?.service)
  const serviceOptions = [...SERVICE_KINDS.map((k) => ({ value: k.key, label: k.label })), ...(service && !known ? [{ value: service.service, label: serviceLabel(service.service) }] : [])]
  const [key, setKey] = useState<string>(service?.service ?? '')
  const [frequency, setFrequency] = useState<ServiceFrequency>(service?.frequency ?? 'annual')
  const [fee, setFee] = useState<number | null>(service?.feePence ?? null)
  const [feeProblem, setFeeProblem] = useState<string | null>(null)
  const [startsOn, setStartsOn] = useState<CivilDate | null>(service?.startsOn ?? null)
  const [endsOn, setEndsOn] = useState<CivilDate | null>(service?.endsOn ?? null)
  const [active, setActive] = useState(service?.active ?? true)
  const [notes, setNotes] = useState(service?.notes ?? '')
  const [chooseFirst, setChooseFirst] = useState<string | null>(null)
  const form = useFormErrors()
  const confirm = useConfirm()
  const saveService = useApiMutation('clients.saveService', { invalidates: CLIENT_QUERIES })
  const removeService = useApiMutation('clients.removeService', { invalidates: CLIENT_QUERIES })

  const yearly = annualPence(fee, frequency)

  const save = (): void => {
    if (!key) {
      setChooseFirst('Choose the service.')
      return
    }
    if (feeProblem) return
    const values: ServiceInput = { service: key, frequency, feePence: fee, startsOn, endsOn, active, notes: notes.trim() || null }
    saveService.mutate(service ? { clientId, id: service.id, values } : { clientId, values }, {
      onSuccess: (s) => {
        toast.success(service ? `${s.label} saved` : `${s.label} added`)
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }

  const remove = async (): Promise<void> => {
    if (!service) return
    const ok = await confirm({
      title: `Remove ${service.label}?`,
      body: 'It goes from this client’s services, and deadlines made from it stop being added. To keep a record that it ran, switch it off instead.',
      confirmLabel: 'Remove service',
      tone: 'danger'
    })
    if (!ok) return
    removeService.mutate(
      { id: service.id },
      {
        onSuccess: () => {
          toast.success(`${service.label} removed`)
          onClose()
        },
        onError: (e) => form.fail(e)
      }
    )
  }

  return {
    onClose,
    editing: !!service,
    label: service?.label ?? null,
    serviceKey: key,
    serviceOptions,
    chooseService: (k) => {
      setKey(k)
      setChooseFirst(null)
      form.clear('service')
      if (!service) setFrequency(SERVICE_KINDS.find((s) => s.key === k)?.frequency ?? 'annual')
    },
    frequency,
    setFrequency,
    fee,
    setFee,
    setFeeProblem,
    yearlyPence: yearly !== null && frequency !== 'annual' && frequency !== 'one_off' ? yearly : null,
    startsOn,
    setStartsOn,
    endsOn,
    setEndsOn,
    active,
    setActive,
    notes,
    setNotes,
    errors: {
      service: chooseFirst ?? form.errors.service ?? null,
      feePence: feeProblem ?? form.errors.feePence ?? null,
      frequency: form.errors.frequency ?? null,
      startsOn: form.errors.startsOn ?? null,
      endsOn: form.errors.endsOn ?? null
    },
    problem: form.problem,
    saving: saveService.isPending,
    save,
    removing: removeService.isPending,
    remove: service ? () => void remove() : undefined
  }
}
