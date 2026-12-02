/**
 * Adding or changing a service the practice provides the client, with its
 * fee in pounds and pence and how often it is charged. Deadlines and the
 * forecast's expected billing follow the services.
 */
import { useState } from 'react'
import type { ClientService, ServiceFrequency, ServiceInput } from '@shared/contracts/clients'
import { SERVICE_FEE_PER, SERVICE_FREQUENCIES, SERVICE_FREQUENCY_LABELS, SERVICE_KINDS, annualPence, serviceLabel } from '@shared/domain/clients'
import { DateInput, Field, MoneyInput, Select, TextArea, Toggle, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import { formatAmountText } from '@renderer/lib/format'
import { useFormErrors } from '../kit/form'
import { CLIENT_QUERIES, FormDialog, Pair } from '../kit/ui'

const FREQUENCY_OPTIONS = SERVICE_FREQUENCIES.map((f) => ({ value: f, label: SERVICE_FREQUENCY_LABELS[f] }))

export function ServiceDialog({ clientId, service, onClose }: { clientId: number; service: ClientService | null; onClose: () => void }): JSX.Element {
  const known = SERVICE_KINDS.some((k) => k.key === service?.service)
  const serviceOptions = [...SERVICE_KINDS.map((k) => ({ value: k.key, label: k.label })), ...(service && !known ? [{ value: service.service, label: serviceLabel(service.service) }] : [])]
  const [key, setKey] = useState<string>(service?.service ?? '')
  const [frequency, setFrequency] = useState<ServiceFrequency>(service?.frequency ?? 'annual')
  const [fee, setFee] = useState<number | null>(service?.feePence ?? null)
  const [feeProblem, setFeeProblem] = useState<string | null>(null)
  const [startsOn, setStartsOn] = useState<string | null>(service?.startsOn ?? null)
  const [endsOn, setEndsOn] = useState<string | null>(service?.endsOn ?? null)
  const [active, setActive] = useState(service?.active ?? true)
  const [notes, setNotes] = useState(service?.notes ?? '')
  const [chooseFirst, setChooseFirst] = useState<string | null>(null)
  const form = useFormErrors()
  const confirm = useConfirm()
  const save = useApiMutation('clients.saveService', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removeService', { invalidates: CLIENT_QUERIES })

  const yearly = annualPence(fee, frequency)

  const submit = (): void => {
    if (!key) {
      setChooseFirst('Choose the service.')
      return
    }
    if (feeProblem) return
    const values: ServiceInput = { service: key, frequency, feePence: fee, startsOn, endsOn, active, notes: notes.trim() || null }
    save.mutate(service ? { clientId, id: service.id, values } : { clientId, values }, {
      onSuccess: (s) => {
        toast.success(service ? `${s.label} saved` : `${s.label} added`)
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }

  const drop = async (): Promise<void> => {
    if (!service) return
    const ok = await confirm({
      title: `Remove ${service.label}?`,
      body: 'It goes from this client’s services, and deadlines made from it stop being added. To keep a record that it ran, switch it off instead.',
      confirmLabel: 'Remove service',
      tone: 'danger'
    })
    if (!ok) return
    remove.mutate({ id: service.id }, { onSuccess: () => {
          toast.success(`${service.label} removed`)
          onClose()
        }, onError: (e) => form.fail(e) })
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={service ? `Edit ${service.label}` : 'Add a service'}
      what="add or change services"
      saveLabel={service ? 'Save service' : 'Add service'}
      saving={save.isPending}
      onSave={submit}
      onRemove={service ? () => void drop() : undefined}
      removeLabel="Remove service"
      removing={remove.isPending}
      problem={form.problem}
    >
      <Field label="Service" error={chooseFirst ?? form.errors.service ?? null}>
        <Select
          value={key}
          placeholder="Choose a service…"
          options={serviceOptions}
          onChange={(k) => {
            setKey(k)
            setChooseFirst(null)
            form.clear('service')
            if (!service) setFrequency(SERVICE_KINDS.find((s) => s.key === k)?.frequency ?? 'annual')
          }}
          autoFocus
        />
      </Field>
      <Pair>
        <Field label="Fee" optional hint={yearly !== null && frequency !== 'annual' && frequency !== 'one_off' ? `${formatAmountText(yearly)} over a year` : undefined} error={feeProblem ?? form.errors.feePence ?? null}>
          <MoneyInput value={fee} onChange={setFee} onValidityChange={setFeeProblem} label="The fee" aria-label={`Fee, ${SERVICE_FEE_PER[frequency]}`} />
        </Field>
        <Field label="Charged" error={form.errors.frequency ?? null}>
          <Select value={frequency} onChange={setFrequency} options={FREQUENCY_OPTIONS} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Starts" optional error={form.errors.startsOn ?? null}>
          <DateInput value={startsOn} onChange={setStartsOn} />
        </Field>
        <Field label="Ends" optional error={form.errors.endsOn ?? null}>
          <DateInput value={endsOn} onChange={setEndsOn} min={startsOn ?? undefined} />
        </Field>
      </Pair>
      <Toggle label="Running" description="Off keeps the service on file without new deadlines or expected fees" checked={active} onChange={setActive} />
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
      </Field>
    </FormDialog>
  )
}
