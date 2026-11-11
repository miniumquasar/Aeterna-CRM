/**
 * The client's full record, in four groups: details, references, contact
 * and practice. References are checked as they are typed, and one that
 * fails is still saved, with a note and a flag under Issues. Only what
 * changed is sent. An edit that changes what HMRC's identity rests on (the
 * VAT number, the name, the trading name or the VAT registration date) is
 * checked against the practice's data first, and the person is asked
 * before it is saved when there is something to know (useIdentityRecheck).
 * A manager or partner can delete the client from here,
 * which is refused while records the practice must keep exist (Former
 * client is offered instead).
 */
import { useMemo, useState } from 'react'
import type { HmrcIdentityChangeCheck } from '@shared/contracts/hmrc'
import {
  CLIENT_TYPES,
  CLIENT_TYPE_LABELS,
  VAT_SCHEMES,
  VAT_SCHEME_LABELS,
  VAT_STAGGERS,
  VAT_STAGGER_LABELS,
  codeProblem,
  emailProblem,
  hasCompanyRecord,
  isPerson,
  phoneProblem,
  tidyPostcode,
  type Client,
  type ClientInput,
  type ClientType,
  type VatScheme,
  type VatStagger,
  type YearEnd
} from '@shared/contracts/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_DESCRIPTIONS, CLIENT_STATUS_LABELS, isNoLongerStatus, type ClientStatus } from '@shared/domain/client-status'
import { todayInLondon } from '@shared/domain/dates'
import {
  checkAccountsOfficeReference,
  checkAuthenticationCode,
  checkCharityNumber,
  checkCompanyNumber,
  checkNino,
  checkPayeReference,
  checkUtr,
  checkVatNumber,
  formatAccountsOfficeReference,
  formatUtr,
  formatVatNumber
} from '@shared/domain/references'
import { DateInput, Field, Select, Tabs, TextArea, TextInput, Toggle, toast, useConfirm } from '@renderer/components/ui'
import { call, errorMessage, useApiMutation, useApiQuery } from '@renderer/lib/api'
import { navigate } from '@renderer/stores/router'
import { PersonSelect, ReferenceField, SealedField, YearEndField } from './kit/fields'
import { useFormErrors } from './kit/form'
import { CLIENT_QUERIES, FormDialog, Pair } from './kit/ui'
import { useIdentityRecheck } from './useIdentityRecheck'

type Group = 'details' | 'references' | 'contact' | 'practice'

const GROUP_OF: Record<string, Group> = {
  name: 'details',
  tradingName: 'details',
  type: 'details',
  status: 'details',
  code: 'details',
  yearEnd: 'details',
  incorporationDate: 'details',
  dateOfBirth: 'details',
  notes: 'details',
  companyNumber: 'references',
  chAuthCode: 'references',
  utr: 'references',
  ctUtr: 'references',
  nino: 'references',
  vatNumber: 'references',
  vatStagger: 'references',
  vatScheme: 'references',
  vatRegisteredOn: 'references',
  mtdVat: 'references',
  payeRef: 'references',
  accountsOfficeRef: 'references',
  charityNumber: 'references',
  email: 'contact',
  phone: 'contact',
  website: 'contact',
  address: 'contact',
  assignedToId: 'practice',
  partnerId: 'practice',
  engagementLetterOn: 'practice',
  relationshipEndedOn: 'practice'
}

interface Draft {
  name: string
  tradingName: string
  type: ClientType
  status: ClientStatus
  code: string
  yearEnd: YearEnd | null
  incorporationDate: string | null
  dateOfBirth: string | null
  notes: string
  companyNumber: string
  utr: string
  ctUtr: string
  vatNumber: string
  vatStagger: VatStagger | ''
  vatScheme: VatScheme | ''
  vatRegisteredOn: string | null
  mtdVat: boolean
  payeRef: string
  accountsOfficeRef: string
  charityNumber: string
  /** undefined: keep what's held; null: remove it; text: the new value. */
  nino: string | null | undefined
  chAuthCode: string | null | undefined
  email: string
  phone: string
  website: string
  line1: string
  line2: string
  town: string
  county: string
  postcode: string
  country: string
  assignedToId: number | null
  partnerId: number | null
  engagementLetterOn: string | null
  relationshipEndedOn: string | null
}

function draftOf(c: Client): Draft {
  return {
    name: c.name,
    tradingName: c.tradingName ?? '',
    type: c.type,
    status: c.status,
    code: c.code,
    yearEnd: c.yearEnd,
    incorporationDate: c.incorporationDate,
    dateOfBirth: c.dateOfBirth,
    notes: c.notes ?? '',
    companyNumber: c.companyNumber ?? '',
    utr: c.utr ?? '',
    ctUtr: c.ctUtr ?? '',
    vatNumber: c.vatNumber ?? '',
    vatStagger: c.vatStagger ?? '',
    vatScheme: c.vatScheme ?? '',
    vatRegisteredOn: c.vatRegisteredOn,
    mtdVat: c.mtdVat,
    payeRef: c.payeRef ?? '',
    accountsOfficeRef: c.accountsOfficeRef ?? '',
    charityNumber: c.charityNumber ?? '',
    nino: undefined,
    chAuthCode: undefined,
    email: c.email ?? '',
    phone: c.phone ?? '',
    website: c.website ?? '',
    line1: c.address.line1 ?? '',
    line2: c.address.line2 ?? '',
    town: c.address.town ?? '',
    county: c.address.county ?? '',
    postcode: c.address.postcode ?? '',
    country: c.address.country ?? '',
    assignedToId: c.assignedTo?.id ?? null,
    partnerId: c.partner?.id ?? null,
    engagementLetterOn: c.engagementLetterOn,
    relationshipEndedOn: c.relationshipEndedOn
  }
}

const blank = (s: string): string | null => (s.trim() === '' ? null : s.trim())

/** Only what changed, as the update channel takes it. */
function changes(c: Client, d: Draft): ClientInput {
  const out: ClientInput = {}
  const text = <K extends keyof ClientInput>(key: K, now: string, was: string | null): void => {
    if ((blank(now) ?? null) !== (was ?? null)) (out as Record<string, unknown>)[key] = blank(now)
  }
  if (d.name.trim() !== c.name) out.name = d.name.trim()
  text('tradingName', d.tradingName, c.tradingName)
  if (d.type !== c.type) out.type = d.type
  if (d.status !== c.status) out.status = d.status
  if (d.code.trim().toUpperCase() !== c.code.toUpperCase()) out.code = d.code.trim()
  if (JSON.stringify(d.yearEnd) !== JSON.stringify(c.yearEnd)) out.yearEnd = d.yearEnd
  if (d.incorporationDate !== c.incorporationDate) out.incorporationDate = d.incorporationDate
  if (d.dateOfBirth !== c.dateOfBirth) out.dateOfBirth = d.dateOfBirth
  text('notes', d.notes, c.notes)
  text('companyNumber', d.companyNumber, c.companyNumber)
  text('utr', d.utr, c.utr)
  text('ctUtr', d.ctUtr, c.ctUtr)
  text('vatNumber', d.vatNumber, c.vatNumber)
  if ((d.vatStagger || null) !== c.vatStagger) out.vatStagger = d.vatStagger || null
  if ((d.vatScheme || null) !== c.vatScheme) out.vatScheme = d.vatScheme || null
  if (d.vatRegisteredOn !== c.vatRegisteredOn) out.vatRegisteredOn = d.vatRegisteredOn
  if (d.mtdVat !== c.mtdVat) out.mtdVat = d.mtdVat
  text('payeRef', d.payeRef, c.payeRef)
  text('accountsOfficeRef', d.accountsOfficeRef, c.accountsOfficeRef)
  text('charityNumber', d.charityNumber, c.charityNumber)
  if (d.nino === null) out.nino = null
  else if (d.nino !== undefined && d.nino.trim()) out.nino = d.nino.trim()
  if (d.chAuthCode === null) out.chAuthCode = null
  else if (d.chAuthCode !== undefined && d.chAuthCode.trim()) out.chAuthCode = d.chAuthCode.trim()
  text('email', d.email, c.email)
  text('phone', d.phone, c.phone)
  text('website', d.website, c.website)
  const address = { line1: d.line1, line2: d.line2, town: d.town, county: d.county, postcode: d.postcode, country: d.country }
  const before = c.address
  const addressChanged = (Object.keys(address) as Array<keyof typeof address>).some((k) => (blank(address[k]) ?? null) !== (before[k] ?? null))
  if (addressChanged) out.address = Object.fromEntries(Object.entries(address).map(([k, v]) => [k, blank(v)]))
  if (d.assignedToId !== (c.assignedTo?.id ?? null)) out.assignedToId = d.assignedToId
  if (d.partnerId !== (c.partner?.id ?? null)) out.partnerId = d.partnerId
  if (d.engagementLetterOn !== c.engagementLetterOn) out.engagementLetterOn = d.engagementLetterOn
  if (d.relationshipEndedOn !== c.relationshipEndedOn) out.relationshipEndedOn = d.relationshipEndedOn
  return out
}

const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const STATUS_OPTIONS = CLIENT_STATUSES.map((s) => ({ value: s, label: CLIENT_STATUS_LABELS[s] }))
const STAGGER_OPTIONS = VAT_STAGGERS.map((s) => ({ value: s, label: VAT_STAGGER_LABELS[s] }))
const SCHEME_OPTIONS = VAT_SCHEMES.map((s) => ({ value: s, label: VAT_SCHEME_LABELS[s] }))

/** What the check found, in main's words: the warning, the clients that may be the same business, and what to do. */
function IdentityRecheckBody({ check }: { check: HmrcIdentityChangeCheck }): JSX.Element {
  const more = check.otherPossibleMatches
  return (
    <div className="flex flex-col gap-3">
      {check.warning && <p>{check.warning}</p>}
      {(check.possibleMatches.length > 0 || more > 0) && (
        <div>
          <p className="font-medium text-fg">Other clients that may be the same business</p>
          <ul className="mt-1 list-disc pl-5">
            {check.possibleMatches.map((m) => (
              <li key={m.id}>
                {m.name}: {m.sharesText}
              </li>
            ))}
            {more > 0 && <li>{check.possibleMatches.length > 0 ? `${more} more that you can’t open` : `${more} that you can’t open`}</li>}
          </ul>
        </div>
      )}
      <p>
        <span className="font-medium text-fg">Recommended: </span>
        {check.recommended.sentence}
      </p>
    </div>
  )
}

export function ClientEditDialog({ client, onClose, startAt = 'details' }: { client: Client; onClose: () => void; startAt?: Group }): JSX.Element {
  const [d, setD] = useState<Draft>(() => draftOf(client))
  const [group, setGroup] = useState<Group>(startAt)
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const confirm = useConfirm()
  const options = useApiQuery('clients.filterOptions', undefined)
  const save = useApiMutation('clients.update', { invalidates: CLIENT_QUERIES })
  const setStatus = useApiMutation('clients.setStatus', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.delete', { invalidates: CLIENT_QUERIES })
  const [checking, setChecking] = useState(false)
  const identity = useIdentityRecheck(client)
  const today = useMemo(() => todayInLondon(), [])

  const set = <K extends keyof Draft>(key: K, value: Draft[K], field: string = key): void => {
    setD((x) => ({ ...x, [key]: value }))
    form.clear(field)
    setLocal((l) => {
      if (!(field in l)) return l
      const next = { ...l }
      delete next[field]
      return next
    })
  }
  const err = (field: string): string | null => local[field] ?? form.errors[field] ?? null

  const company = hasCompanyRecord(d.type)
  const person = isPerson(d.type)

  const submit = async (): Promise<void> => {
    const problems: Record<string, string> = {}
    if (!d.name.trim()) problems.name = 'Enter the client’s name.'
    const code = codeProblem(d.code)
    if (code) problems.code = code
    const email = emailProblem(d.email)
    if (email) problems.email = email
    const phone = phoneProblem(d.phone)
    if (phone) problems.phone = phone
    setLocal(problems)
    const first = Object.keys(problems)[0]
    if (first) {
      setGroup(GROUP_OF[first] ?? 'details')
      return
    }
    const values = changes(client, d)
    if (Object.keys(values).length === 0) {
      onClose()
      return
    }
    const answer = await identity.recheck(values)
    if (answer.kind === 'ask') {
      const go = await confirm({
        title: 'Check this before saving',
        body: <IdentityRecheckBody check={answer.check} />,
        confirmLabel: 'Save anyway',
        cancelLabel: 'Go back'
      })
      if (!go) return
    } else if (answer.kind === 'failed') {
      const go = await confirm({
        title: 'The check couldn’t be made',
        body: `These changes couldn’t be checked against the practice’s other clients and HMRC’s record. ${answer.message}\n\nYou can still save them.`,
        confirmLabel: 'Save anyway',
        cancelLabel: 'Go back'
      })
      if (!go) return
    }
    save.mutate(
      { id: client.id, values },
      {
        onSuccess: (r) => {
          if (r.notes.length) toast.warning('Saved, with a note', { description: r.notes.join(' '), durationMs: 9000 })
          else toast.success('Changes saved')
          onClose()
        },
        onError: (e) => {
          const field = form.fail(e)
          if (field) setGroup(GROUP_OF[field] ?? 'details')
        }
      }
    )
  }

  const tryDelete = async (): Promise<void> => {
    setChecking(true)
    let check
    try {
      check = await call('clients.deleteCheck', { id: client.id })
    } catch (e) {
      toast.error('The client couldn’t be checked for deleting', { description: errorMessage(e) })
      return
    } finally {
      setChecking(false)
    }
    if (!check.canDelete) {
      const former = check.suggestFormer && check.blockers.length > 0
      const ok = await confirm({
        title: `${client.name} can’t be deleted`,
        body: `${check.reason ?? ''}${former ? '\n\nMark them as a former client instead: everything is kept, and everyday work (deadlines, reminders, risk) leaves them out.' : ''}`,
        confirmLabel: former ? 'Mark as former client' : 'OK',
        cancelLabel: former ? 'Keep as they are' : 'Close'
      })
      if (ok && former) {
        setStatus.mutate(
          { ids: [client.id], status: 'former_client' },
          { onSuccess: () => toast.success(`${client.name} is now a former client`), onError: (e) => toast.error('The status couldn’t be changed', { description: e.message }) }
        )
        onClose()
      }
      return
    }
    const ok = await confirm({
      title: `Delete ${client.name}?`,
      body: `Their contacts, services and registers are deleted with them, and the code ${client.code} won’t be given out again. This can’t be undone.${check.suggestFormer ? '\n\nIf the practice has stopped acting for them, mark them as a former client instead.' : ''}`,
      confirmLabel: 'Delete client',
      tone: 'danger'
    })
    if (!ok) return
    remove.mutate(
      { id: client.id },
      {
        onSuccess: () => {
          toast.success(`${client.name} deleted`)
          onClose()
          navigate('clients', {}, { replace: true })
        },
        onError: (e) => toast.error(`${client.name} wasn’t deleted`, { description: e.message })
      }
    )
  }

  const noLongerNow = isNoLongerStatus(d.status)
  const tabs = [
    { id: 'details', label: 'Details' },
    { id: 'references', label: 'References' },
    { id: 'contact', label: 'Contact' },
    { id: 'practice', label: 'Practice' }
  ]

  return (
    <FormDialog
      open
      onClose={onClose}
      title={`Edit ${client.name}`}
      what="change clients"
      description={`${client.code} · ${CLIENT_TYPE_LABELS[client.type]}`}
      size="lg"
      saveLabel="Save changes"
      saving={identity.checking || save.isPending}
      onSave={() => void submit()}
      onRemove={client.can.delete ? () => void tryDelete() : undefined}
      removeLabel="Delete client…"
      removing={checking || remove.isPending}
      problem={form.problem}
    >
      <Tabs label="Parts of the client record" variant="pill" tabs={tabs} value={group} onChange={(id) => setGroup(id as Group)} panelClassName="pt-5">
        {group === 'details' && (
          <div className="flex flex-col gap-4">
            <Field label="Client name" error={err('name')}>
              <TextInput value={d.name} onChange={(e) => set('name', e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Trading name" optional hint="Other names it goes by are kept on the Registers tab" error={err('tradingName')}>
              <TextInput value={d.tradingName} onChange={(e) => set('tradingName', e.target.value)} autoComplete="off" />
            </Field>
            <Pair>
              <Field label="Type of client" error={err('type')}>
                <Select value={d.type} onChange={(v) => set('type', v)} options={TYPE_OPTIONS} />
              </Field>
              <Field label="Status" hint={CLIENT_STATUS_DESCRIPTIONS[d.status]} error={err('status')}>
                <Select value={d.status} onChange={(v) => set('status', v)} options={STATUS_OPTIONS} />
              </Field>
            </Pair>
            <Pair>
              <Field
                label="Client code"
                hint={client.can.changeCode ? 'Can be changed, never removed: the client’s records are kept under it' : 'Only a manager or a partner can change it'}
                error={err('code')}
              >
                <TextInput value={d.code} onChange={(e) => set('code', e.target.value.toUpperCase())} readOnly={!client.can.changeCode} className="ref-figures" autoComplete="off" />
              </Field>
              <YearEndField value={d.yearEnd} onChange={(v) => set('yearEnd', v)} error={err('yearEnd')} />
            </Pair>
            <Pair>
              {(company || d.incorporationDate) && (
                <Field label="Incorporated on" optional error={err('incorporationDate')}>
                  <DateInput value={d.incorporationDate} onChange={(v) => set('incorporationDate', v)} max={today} />
                </Field>
              )}
              {(person || d.dateOfBirth) && (
                <Field label="Date of birth" optional error={err('dateOfBirth')}>
                  <DateInput value={d.dateOfBirth} onChange={(v) => set('dateOfBirth', v)} max={today} />
                </Field>
              )}
            </Pair>
            <Field label="Notes" optional error={err('notes')}>
              <TextArea value={d.notes} onChange={(e) => set('notes', e.target.value)} rows={4} />
            </Field>
          </div>
        )}
        {group === 'references' && (
          <div className="flex flex-col gap-4">
            <p className="text-[13px] leading-5 text-fg-muted">Each reference is checked as you type. One that doesn’t pass is still saved as entered, with a note, and flagged under Issues until it is corrected.</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {(company || d.companyNumber) && (
                <ReferenceField label="Company number" value={d.companyNumber} onChange={(v) => set('companyNumber', v)} check={checkCompanyNumber} shape="8 digits, or 2 letters and 6 digits" error={err('companyNumber')} />
              )}
              {(company || client.chAuthCode.set) && (
                <SealedField label="Companies House authentication code" held={client.chAuthCode.set} value={d.chAuthCode} onChange={(v) => set('chAuthCode', v)} check={checkAuthenticationCode} shape="6 letters and digits" error={err('chAuthCode')} />
              )}
              <ReferenceField label={company ? 'UTR' : 'Self Assessment UTR'} value={d.utr} onChange={(v) => set('utr', v)} check={checkUtr} format={formatUtr} shape="10 digits" error={err('utr')} />
              {(company || d.ctUtr) && <ReferenceField label="Corporation Tax UTR" value={d.ctUtr} onChange={(v) => set('ctUtr', v)} check={checkUtr} format={formatUtr} shape="10 digits" error={err('ctUtr')} />}
              {(person || client.nino.set) && (
                <SealedField label="National Insurance number" held={client.nino.set} value={d.nino} onChange={(v) => set('nino', v)} check={checkNino} shape="2 letters, 6 digits and a letter A to D" error={err('nino')} />
              )}
              <ReferenceField label="VAT number" value={d.vatNumber} onChange={(v) => set('vatNumber', v)} check={checkVatNumber} format={formatVatNumber} shape="9 digits; the GB prefix is optional" error={err('vatNumber')} />
              {(d.vatNumber.trim() || d.vatStagger || d.vatScheme || d.vatRegisteredOn || d.mtdVat) && (
                <>
                  <Field label="VAT periods" optional error={err('vatStagger')}>
                    <Select value={d.vatStagger} onChange={(v) => set('vatStagger', v)} options={STAGGER_OPTIONS} placeholder="Not set" />
                  </Field>
                  <Field label="VAT scheme" optional error={err('vatScheme')}>
                    <Select value={d.vatScheme} onChange={(v) => set('vatScheme', v)} options={SCHEME_OPTIONS} placeholder="Not set" />
                  </Field>
                  {/* No upper limit: HMRC can give a registration date still to come. */}
                  <Field label="VAT registration date" optional hint="As on the VAT registration certificate" error={err('vatRegisteredOn')}>
                    <DateInput value={d.vatRegisteredOn} onChange={(v) => set('vatRegisteredOn', v)} />
                  </Field>
                  <div className="sm:pt-6">
                    <Toggle label="Making Tax Digital for VAT" description="Returns go through MTD-compatible software" checked={d.mtdVat} onChange={(v) => set('mtdVat', v)} />
                  </div>
                </>
              )}
              <ReferenceField label="Employer PAYE reference" value={d.payeRef} onChange={(v) => set('payeRef', v)} check={checkPayeReference} shape="123/AB45678" error={err('payeRef')} />
              <ReferenceField
                label="Accounts Office reference"
                value={d.accountsOfficeRef}
                onChange={(v) => set('accountsOfficeRef', v)}
                check={checkAccountsOfficeReference}
                format={formatAccountsOfficeReference}
                shape="13 characters, like 123PA00123456"
                error={err('accountsOfficeRef')}
              />
              {(d.type === 'charity' || d.charityNumber) && (
                <ReferenceField label="Charity number" value={d.charityNumber} onChange={(v) => set('charityNumber', v)} check={checkCharityNumber} shape="Up to 7 digits, SC0 and 5 digits, or NIC and 6 digits" error={err('charityNumber')} />
              )}
            </div>
          </div>
        )}
        {group === 'contact' && (
          <div className="flex flex-col gap-4">
            <Pair>
              <Field label="Email" optional error={err('email')}>
                <TextInput type="email" value={d.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" />
              </Field>
              <Field label="Phone" optional error={err('phone')}>
                <TextInput type="tel" value={d.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="off" />
              </Field>
            </Pair>
            <Field label="Website" optional error={err('website')}>
              <TextInput value={d.website} onChange={(e) => set('website', e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Address line 1" optional error={err('address')}>
              <TextInput value={d.line1} onChange={(e) => set('line1', e.target.value, 'address')} autoComplete="off" />
            </Field>
            <Field label="Address line 2" optional>
              <TextInput value={d.line2} onChange={(e) => set('line2', e.target.value, 'address')} autoComplete="off" />
            </Field>
            <Pair>
              <Field label="Town or city" optional>
                <TextInput value={d.town} onChange={(e) => set('town', e.target.value, 'address')} autoComplete="off" />
              </Field>
              <Field label="County" optional>
                <TextInput value={d.county} onChange={(e) => set('county', e.target.value, 'address')} autoComplete="off" />
              </Field>
            </Pair>
            <Pair>
              <Field label="Postcode" optional warning={d.postcode.trim() && !tidyPostcode(d.postcode).looksRight && !d.country.trim() ? 'That doesn’t look like a UK postcode. It is kept as typed.' : null}>
                <TextInput value={d.postcode} onChange={(e) => set('postcode', e.target.value, 'address')} autoComplete="off" />
              </Field>
              <Field label="Country" optional hint="Leave empty for the United Kingdom">
                <TextInput value={d.country} onChange={(e) => set('country', e.target.value, 'address')} autoComplete="off" />
              </Field>
            </Pair>
          </div>
        )}
        {group === 'practice' && (
          <div className="flex flex-col gap-4">
            <Pair>
              <PersonSelect
                label="Looked after by"
                value={d.assignedToId}
                onChange={(v) => set('assignedToId', v)}
                people={options.data?.people ?? (client.assignedTo ? [client.assignedTo] : [])}
                hint={client.can.assign ? 'Staff see only the clients they look after' : 'Only a manager or a partner can change this'}
                disabled={!client.can.assign}
                error={err('assignedToId')}
              />
              <PersonSelect
                label="Responsible partner"
                value={d.partnerId}
                onChange={(v) => set('partnerId', v)}
                people={options.data?.partners ?? (client.partner ? [client.partner] : [])}
                emptyLabel="Not chosen"
                disabled={!client.can.assign}
                error={err('partnerId')}
              />
            </Pair>
            <Pair>
              <Field label="Engagement letter signed" optional error={err('engagementLetterOn')}>
                <DateInput value={d.engagementLetterOn} onChange={(v) => set('engagementLetterOn', v)} max={today} />
              </Field>
              {(noLongerNow || d.relationshipEndedOn) && (
                <Field label="Relationship ended" optional hint="AML records are kept five years from this date" error={err('relationshipEndedOn')}>
                  <DateInput value={d.relationshipEndedOn} onChange={(v) => set('relationshipEndedOn', v)} max={today} />
                </Field>
              )}
            </Pair>
          </div>
        )}
      </Tabs>
    </FormDialog>
  )
}
