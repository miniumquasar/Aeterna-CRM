/**
 * One work in progress entry: time at an hourly rate or a fixed fee, for a
 * client and (optionally) a service, who did it, and whether it is
 * billable. An entry already on an invoice is shown, not changed. Owned by
 * the work domain.
 */
import { useState } from 'react'
import { FileText } from 'lucide-react'
import { SERVICE_KINDS } from '@shared/domain/clients'
import type { WipEntry, WipInput, WipKind } from '@shared/contracts/work'
import { WIP_KINDS, WIP_KIND_LABELS, formatMinutes } from '@shared/domain/work'
import { timeValue } from '@shared/domain/money'
import { Amount, Checkbox, DateInput, Field, GlassButton, GlassModal, MoneyInput, Segmented, Select, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatDate } from '@renderer/lib/format'
import { useActor } from '@renderer/stores/session'
import { ClientPicker } from '@renderer/screens/clients/kit/fields'
import { Facts, refusedField } from '@renderer/screens/clients/kit/ui'
import { MinutesInput, Pair, StandingBadge, WORK_QUERIES, WorkFormDialog, usePeopleOptions, useToday } from './kit'

export interface WipDialogProps {
  entry: WipEntry | null
  prefill?: { clientId?: number | null }
  onClose: () => void
  /** Opens the invoice an entry is billed on. */
  onOpenInvoice?: (invoiceId: number) => void
}

type ClientRef = { id: number; name: string; code: string } | null

const SERVICE_OPTIONS = [{ value: 'none', label: 'No particular service' }, ...SERVICE_KINDS.map((s) => ({ value: s.key, label: s.label }))]

export function WipDialog({ entry, prefill, onClose, onOpenInvoice }: WipDialogProps): JSX.Element {
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !entry && !!prefill?.clientId })
  if (!entry && prefill?.clientId && !prefillClient.data && !prefillClient.isError) {
    return (
      <WorkFormDialog open onClose={onClose} title="Record time" saveLabel="Record" saving={false} onSave={() => undefined} what="record work">
        <p className="text-sm text-fg-muted">Opening…</p>
      </WorkFormDialog>
    )
  }
  if (entry?.invoice) return <BilledEntry entry={entry} onClose={onClose} onOpenInvoice={onOpenInvoice} />
  const startClient: ClientRef = entry ? { id: entry.client.id, name: entry.client.name, code: entry.client.code } : prefillClient.data ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code } : null
  return <WipForm entry={entry} startClient={startClient} onClose={onClose} />
}

function BilledEntry({ entry: e, onClose, onOpenInvoice }: { entry: WipEntry; onClose: () => void; onOpenInvoice?: (id: number) => void }): JSX.Element {
  const inv = e.invoice!
  return (
    <GlassModal
      open
      onClose={onClose}
      title={e.description}
      description={`${e.client.name} (${e.client.code}) · ${formatDate(e.entryDate)}`}
      footer={
        <>
          {onOpenInvoice && (
            <GlassButton
              variant="ghost"
              icon={FileText}
              className="mr-auto"
              onClick={() => {
                onClose()
                onOpenInvoice(inv.id)
              }}
            >
              Open {inv.number ?? 'the draft invoice'}
            </GlassButton>
          )}
          <GlassButton variant="primary" onClick={onClose}>
            Close
          </GlassButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm leading-6 text-fg">
          This entry is on {inv.number ?? 'a draft invoice'} <StandingBadge standing={inv.status === 'draft' ? 'draft' : inv.status === 'cancelled' ? 'cancelled' : 'open'} />, so it can’t be changed here.{' '}
          {inv.status === 'draft' ? 'Delete the draft to free it.' : 'Raise a credit note if the invoice is wrong.'}
        </p>
        <Facts
          items={[
            { label: 'Value', value: <Amount pence={e.valuePence} /> },
            { label: 'Time', value: e.kind === 'time' ? `${formatMinutes(e.minutes)} at ${formatAmountText(e.ratePence)} an hour` : 'Fixed fee' },
            { label: 'Service', value: e.serviceLabel, empty: 'None in particular' },
            { label: 'Who', value: e.person?.name, empty: 'Not recorded' }
          ]}
        />
      </div>
    </GlassModal>
  )
}

function WipForm({ entry, startClient, onClose }: { entry: WipEntry | null; startClient: ClientRef; onClose: () => void }): JSX.Element {
  const actor = useActor()
  const today = useToday()
  const confirm = useConfirm()
  const [client, setClient] = useState<ClientRef>(startClient)
  const [entryDate, setEntryDate] = useState<string | null>(entry?.entryDate ?? today)
  const [kind, setKind] = useState<WipKind>(entry?.kind ?? 'time')
  const [description, setDescription] = useState(entry?.description ?? '')
  const [service, setService] = useState(entry?.service ?? 'none')
  const [minutes, setMinutes] = useState<number | null>(entry?.minutes ?? null)
  const [rate, setRate] = useState<number | null>(entry?.ratePence ?? null)
  const [fee, setFee] = useState<number | null>(entry?.kind === 'fee' ? entry.valuePence : null)
  const [billable, setBillable] = useState(entry?.billable ?? true)
  const [personId, setPersonId] = useState<number | null>(entry ? (entry.person?.id ?? null) : (actor?.id ?? null))
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const people = usePeopleOptions(entry?.person)
  const save = useApiMutation('wip.save', { invalidates: WORK_QUERIES })
  const remove = useApiMutation('wip.delete', { invalidates: WORK_QUERIES })
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const value = kind === 'time' ? (minutes !== null && rate !== null ? timeValue(minutes, rate) : null) : fee

  const submit = (): void => {
    setProblem(null)
    const next: Record<string, string> = {}
    if (!client) next.clientId = 'Choose the client the work was for.'
    if (!description.trim()) next.description = 'Say what the work was.'
    if (!entryDate) next.entryDate = 'Enter the date.'
    if (kind === 'time' && (minutes === null || minutes === 0)) next.minutes = 'Enter the time spent, like 1:30 or 45m.'
    if (kind === 'time' && rate === null) next.ratePence = 'Enter the hourly rate.'
    if (kind === 'fee' && fee === null) next.valuePence = 'Enter the fee.'
    if (Object.keys(next).length || Object.values(errors).some(Boolean)) {
      setErrors((e) => ({ ...e, ...next }))
      return
    }
    const values: WipInput = {
      clientId: client!.id,
      entryDate: entryDate!,
      kind,
      description: description.trim(),
      service: service === 'none' ? null : service,
      minutes: kind === 'time' ? minutes : null,
      ratePence: kind === 'time' ? rate : null,
      valuePence: kind === 'fee' ? fee : null,
      billable,
      personId
    }
    save.mutate(entry ? { id: entry.id, values } : { values }, {
      onSuccess: (e) => {
        toast.success(entry ? 'Entry saved' : `${formatAmountText(e.valuePence)} recorded`, { description: `${e.client.name} · ${e.description}` })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field && ['clientId', 'entryDate', 'description', 'service', 'minutes', 'ratePence', 'valuePence', 'personId'].includes(f.field)) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const del = async (): Promise<void> => {
    if (!entry) return
    if (!(await confirm({ title: 'Delete this entry?', body: `${formatAmountText(entry.valuePence)} for ${entry.client.name} (${entry.description}) goes from the record. Work in progress is a record the practice must keep; this can’t be undone.`, confirmLabel: 'Delete entry', tone: 'danger' }))) return
    remove.mutate(
      { id: entry.id },
      {
        onSuccess: () => {
          toast.success('Entry deleted')
          onClose()
        },
        onError: (err) => setProblem(refusedField(err).message)
      }
    )
  }

  return (
    <WorkFormDialog
      open
      onClose={onClose}
      title={entry ? 'Work in progress' : 'Record work'}
      description={entry ? `${entry.client.name} (${entry.client.code})` : 'Time at an hourly rate, or a fixed fee, ready to bill'}
      saveLabel={entry ? 'Save' : 'Record'}
      saving={save.isPending}
      onSave={submit}
      onRemove={entry?.can.delete ? () => void del() : undefined}
      removing={remove.isPending}
      problem={problem}
      what="record work"
      testId="wip-save"
    >
      <ClientPicker
        label="Client"
        value={client}
        onChange={(c) => {
          setClient(c)
          clear('clientId')
        }}
        error={errors.clientId ?? null}
      />
      <Pair>
        <Field label="Date" required error={errors.entryDate ?? null}>
          <DateInput
            value={entryDate}
            onChange={(v) => {
              setEntryDate(v)
              clear('entryDate')
            }}
            max={today}
          />
        </Field>
        <Field label="Kind">
          <Segmented label="Kind" value={kind} onChange={setKind} options={WIP_KINDS.map((k) => ({ value: k, label: WIP_KIND_LABELS[k] }))} fullWidth />
        </Field>
      </Pair>
      <Field label="What the work was" required error={errors.description ?? null}>
        <TextInput
          value={description}
          onChange={(e) => {
            setDescription(e.target.value)
            clear('description')
          }}
          maxLength={500}
          autoFocus={!!client}
          data-testid="wip-description"
        />
      </Field>
      <Field label="Service" optional hint="Billing by service adds the entries for each service into one line." error={errors.service ?? null}>
        <Select value={service} onChange={setService} options={SERVICE_OPTIONS} />
      </Field>
      {kind === 'time' ? (
        <Pair>
          <Field label="Time spent" required error={errors.minutes ?? null}>
            <MinutesInput
              value={minutes}
              onChange={(m) => {
                setMinutes(m)
                clear('minutes')
              }}
              onValidityChange={(msg) => (msg ? setErrors((e) => ({ ...e, minutes: msg })) : clear('minutes'))}
            />
          </Field>
          <Field label="Hourly rate" required error={errors.ratePence ?? null}>
            <MoneyInput
              value={rate}
              onChange={(p) => {
                setRate(p)
                clear('ratePence')
              }}
              label="The hourly rate"
              onValidityChange={(msg) => (msg ? setErrors((e) => ({ ...e, ratePence: msg })) : clear('ratePence'))}
            />
          </Field>
        </Pair>
      ) : (
        <Field label="Fee" required error={errors.valuePence ?? null}>
          <MoneyInput
            value={fee}
            onChange={(p) => {
              setFee(p)
              clear('valuePence')
            }}
            label="The fee"
            onValidityChange={(msg) => (msg ? setErrors((e) => ({ ...e, valuePence: msg })) : clear('valuePence'))}
          />
        </Field>
      )}
      <p className="flex items-baseline justify-between rounded-xl bg-fg/[0.03] px-4 py-2.5 text-sm" aria-live="polite">
        <span className="text-fg-muted">{kind === 'time' && minutes !== null && rate !== null ? `${formatMinutes(minutes)} at ${formatAmountText(rate)} an hour` : 'Value'}</span>
        <Amount pence={value} className="font-semibold text-fg" />
      </p>
      <Pair>
        <Field label="Who did it" error={errors.personId ?? null}>
          <Select value={personId === null ? 'none' : String(personId)} options={people.options.map((o) => (o.value === 'none' ? { ...o, label: 'Not recorded' } : o))} disabled={people.loading} onChange={(v) => setPersonId(v === 'none' ? null : Number(v))} />
        </Field>
        <Field label="Billing">
          <div className="pt-1.5">
            <Checkbox checked={billable} onChange={setBillable} label="Billable" description="Untick for work written off or covered by a fixed fee." />
          </div>
        </Field>
      </Pair>
    </WorkFormDialog>
  )
}
