/**
 * One work in progress entry: state and actions for WipDialogView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the work
 * domain.
 *
 * Two hooks, because a new entry for a client starts from the client's name:
 *  - useWipDialog() reads that client first (`clients.get`, only for a new
 *    entry with a client to start from) and says what the dialog shows:
 *    Opening… while it is read, an entry already on an invoice (shown, not
 *    changed, with the way to that invoice and how to free it), or the form
 *    with the client it starts from;
 *  - useWipForm() holds the form once it can: the client, the date (today
 *    for a new entry, and never later than today), time at an hourly rate or
 *    a fixed fee, what the work was, the service, the time and the rate or
 *    the fee with their typing mistakes, the value worked out from them, who
 *    did it (the person signed in, for a new one) and whether it is
 *    billable; the dialog's own check and the fields a refusal sends the
 *    person to. Save runs `wip.save`, and Delete, after asking first,
 *    `wip.delete`, each invalidating through WORK_QUERIES, with the same
 *    toasts.
 *
 *   const opening = useWipDialog(props)
 *   // 'billed': <BilledEntryView {...opening.billed} />
 *   // 'ready':  <WipDialogView {...useWipForm({ entry, startClient: opening.startClient, onClose })} />
 */
import { useState } from 'react'
import type { WipEntry, WipInput, WipInvoiceRef } from '@shared/contracts/work'
import { SERVICE_KINDS } from '@shared/domain/clients'
import type { CivilDate } from '@shared/domain/dates'
import { timeValue } from '@shared/domain/money'
import { WIP_KINDS, WIP_KIND_LABELS, formatMinutes, type InvoiceStanding, type WipKind } from '@shared/domain/work'
import type { SegmentedOption, SelectOption } from '@renderer/components/ui'
import { useConfirm } from '@renderer/stores/confirm'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { formatAmountText, formatDate } from '@renderer/lib/format'
import { useActor } from '@renderer/stores/session'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { WORK_QUERIES, usePeopleOptions, useToday } from './kit'

export interface WipDialogProps {
  entry: WipEntry | null
  prefill?: { clientId?: number | null }
  onClose: () => void
  /** Opens the invoice an entry is billed on. */
  onOpenInvoice?: (invoiceId: number) => void
}

/** The client an entry is for, as the picker shows it; null until one is chosen. */
export type WipClient = { id: number; name: string; code: string } | null

/** An entry already on an invoice: shown, not changed. */
export interface BilledEntryState {
  onClose: () => void
  /** The entry's description. */
  title: string
  /** The client, by name and code, and the entry's date. */
  description: string
  /** Close the dialog and open the invoice; null when the dialog offers no way there. */
  openInvoice: (() => void) | null
  /** 'Open INV-0005', or 'Open the draft invoice'. */
  openInvoiceLabel: string
  /** The invoice's number, or 'a draft invoice'. */
  invoiceName: string
  standing: InvoiceStanding
  /** How to free the entry: delete the draft, or raise a credit note. */
  remedy: string
  valuePence: number
  /** The time at its rate, or 'Fixed fee'. */
  timeText: string
  serviceLabel: string | null
  personName: string | null
}

/** What the dialog shows: Opening… while the client is read, an entry already billed, or the form with the client it starts from. */
export type WipDialogOpening = { state: 'opening' } | { state: 'billed'; billed: BilledEntryState } | { state: 'ready'; startClient: WipClient }

export function useWipDialog({ entry, prefill, onClose, onOpenInvoice }: WipDialogProps): WipDialogOpening {
  // A new entry for a client needs the client's name for the picker: read it first.
  const prefillClient = useApiQuery('clients.get', { id: prefill?.clientId ?? 0 }, { enabled: !entry && !!prefill?.clientId })
  if (!entry && prefill?.clientId && !prefillClient.data && !prefillClient.isError) return { state: 'opening' }
  if (entry?.invoice) return { state: 'billed', billed: billedEntry(entry, entry.invoice, onClose, onOpenInvoice) }
  const startClient: WipClient = entry
    ? { id: entry.client.id, name: entry.client.name, code: entry.client.code }
    : prefillClient.data
      ? { id: prefillClient.data.id, name: prefillClient.data.name, code: prefillClient.data.code }
      : null
  return { state: 'ready', startClient }
}

function billedEntry(e: WipEntry, inv: WipInvoiceRef, onClose: () => void, onOpenInvoice: ((invoiceId: number) => void) | undefined): BilledEntryState {
  return {
    onClose,
    title: e.description,
    description: `${e.client.name} (${e.client.code}) · ${formatDate(e.entryDate)}`,
    openInvoice: onOpenInvoice
      ? () => {
          onClose()
          onOpenInvoice(inv.id)
        }
      : null,
    openInvoiceLabel: `Open ${inv.number ?? 'the draft invoice'}`,
    invoiceName: inv.number ?? 'a draft invoice',
    standing: inv.status === 'draft' ? 'draft' : inv.status === 'cancelled' ? 'cancelled' : 'open',
    remedy: inv.status === 'draft' ? 'Delete the draft to free it.' : 'Raise a credit note if the invoice is wrong.',
    valuePence: e.valuePence,
    timeText: e.kind === 'time' ? `${formatMinutes(e.minutes)} at ${formatAmountText(e.ratePence)} an hour` : 'Fixed fee',
    serviceLabel: e.serviceLabel,
    personName: e.person?.name ?? null
  }
}

export interface WipFormInput {
  entry: WipEntry | null
  /** The client the form starts from, as useWipDialog() read it. */
  startClient: WipClient
  onClose: () => void
}

export interface WipFormState {
  onClose: () => void
  /** 'Work in progress', or 'Record work'. */
  title: string
  /** The entry's client, by name and code; for a new one, what an entry is. */
  description: string
  saveLabel: string
  saving: boolean
  save: () => void
  /** Delete, after asking first; undefined for a new entry or one the person can't delete. */
  remove: (() => void) | undefined
  removing: boolean
  /** A refusal that names no field. */
  problem: string | null
  /** The dialog's check, the typing mistakes and the refusals that name a field, by field. */
  errors: Readonly<Record<string, string>>
  client: WipClient
  chooseClient: (client: WipClient) => void
  entryDate: CivilDate | null
  changeEntryDate: (on: CivilDate | null) => void
  /** The latest date an entry can have. */
  today: CivilDate
  kind: WipKind
  setKind: (kind: WipKind) => void
  kindOptions: ReadonlyArray<SegmentedOption<WipKind>>
  /** What the work was. */
  workDescription: string
  changeWorkDescription: (text: string) => void
  /** The box for what the work was takes the focus once a client is chosen. */
  focusDescription: boolean
  /** 'none', or the service's key. */
  service: string
  setService: (service: string) => void
  serviceOptions: ReadonlyArray<SelectOption<string>>
  minutes: number | null
  changeMinutes: (minutes: number | null) => void
  /** A typing mistake in the time, or null once it reads. */
  minutesValidity: (message: string | null) => void
  rate: number | null
  changeRate: (pence: number | null) => void
  /** A typing mistake in the rate, or null once it reads. */
  rateValidity: (message: string | null) => void
  fee: number | null
  changeFee: (pence: number | null) => void
  /** A typing mistake in the fee, or null once it reads. */
  feeValidity: (message: string | null) => void
  /** The time at its rate once both are in, otherwise 'Value'. */
  valueLabel: string
  /** What the entry is worth, or null until it can be worked out. */
  valuePence: number | null
  /** 'none', or the person's id. */
  personValue: string
  personOptions: ReadonlyArray<SelectOption<string>>
  peopleReading: boolean
  choosePerson: (value: string) => void
  billable: boolean
  setBillable: (billable: boolean) => void
}

const KIND_OPTIONS: ReadonlyArray<SegmentedOption<WipKind>> = WIP_KINDS.map((k) => ({ value: k, label: WIP_KIND_LABELS[k] }))
const SERVICE_OPTIONS: ReadonlyArray<SelectOption<string>> = [{ value: 'none', label: 'No particular service' }, ...SERVICE_KINDS.map((s) => ({ value: s.key, label: s.label }))]

/** The fields a refusal can name, each shown under its own box. */
const FIELDS = ['clientId', 'entryDate', 'description', 'service', 'minutes', 'ratePence', 'valuePence', 'personId']

export function useWipForm({ entry, startClient, onClose }: WipFormInput): WipFormState {
  const actor = useActor()
  const today = useToday()
  const confirm = useConfirm()
  const [client, setClient] = useState<WipClient>(startClient)
  const [entryDate, setEntryDate] = useState<CivilDate | null>(entry?.entryDate ?? today)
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
  const saveEntry = useApiMutation('wip.save', { invalidates: WORK_QUERIES })
  const removeEntry = useApiMutation('wip.delete', { invalidates: WORK_QUERIES })

  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const validity =
    (field: string): ((message: string | null) => void) =>
    (message) =>
      message ? setErrors((e) => ({ ...e, [field]: message })) : clear(field)
  const value = kind === 'time' ? (minutes !== null && rate !== null ? timeValue(minutes, rate) : null) : fee

  const save = (): void => {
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
    saveEntry.mutate(entry ? { id: entry.id, values } : { values }, {
      onSuccess: (e) => {
        toast.success(entry ? 'Entry saved' : `${formatAmountText(e.valuePence)} recorded`, { description: `${e.client.name} · ${e.description}` })
        onClose()
      },
      onError: (err) => {
        const f = refusedField(err)
        if (f.field && FIELDS.includes(f.field)) setErrors({ [f.field]: f.message })
        else setProblem(f.message)
      }
    })
  }

  const remove = async (): Promise<void> => {
    if (!entry) return
    if (!(await confirm({ title: 'Delete this entry?', body: `${formatAmountText(entry.valuePence)} for ${entry.client.name} (${entry.description}) goes from the record. Work in progress is a record the practice must keep; this can’t be undone.`, confirmLabel: 'Delete entry', tone: 'danger' }))) return
    removeEntry.mutate(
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

  return {
    onClose,
    title: entry ? 'Work in progress' : 'Record work',
    description: entry ? `${entry.client.name} (${entry.client.code})` : 'Time at an hourly rate, or a fixed fee, ready to bill',
    saveLabel: entry ? 'Save' : 'Record',
    saving: saveEntry.isPending,
    save,
    remove: entry?.can.delete ? () => void remove() : undefined,
    removing: removeEntry.isPending,
    problem,
    errors,
    client,
    chooseClient: (c) => {
      setClient(c)
      clear('clientId')
    },
    entryDate,
    changeEntryDate: (on) => {
      setEntryDate(on)
      clear('entryDate')
    },
    today,
    kind,
    setKind,
    kindOptions: KIND_OPTIONS,
    workDescription: description,
    changeWorkDescription: (text) => {
      setDescription(text)
      clear('description')
    },
    focusDescription: !!client,
    service,
    setService,
    serviceOptions: SERVICE_OPTIONS,
    minutes,
    changeMinutes: (m) => {
      setMinutes(m)
      clear('minutes')
    },
    minutesValidity: validity('minutes'),
    rate,
    changeRate: (p) => {
      setRate(p)
      clear('ratePence')
    },
    rateValidity: validity('ratePence'),
    fee,
    changeFee: (p) => {
      setFee(p)
      clear('valuePence')
    },
    feeValidity: validity('valuePence'),
    valueLabel: kind === 'time' && minutes !== null && rate !== null ? `${formatMinutes(minutes)} at ${formatAmountText(rate)} an hour` : 'Value',
    valuePence: value,
    personValue: personId === null ? 'none' : String(personId),
    personOptions: people.options.map((o) => (o.value === 'none' ? { ...o, label: 'Not recorded' } : o)),
    peopleReading: people.loading,
    choosePerson: (v) => setPersonId(v === 'none' ? null : Number(v)),
    billable,
    setBillable
  }
}
