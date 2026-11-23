/**
 * The dialogs behind the Registers tab: PAYE schemes and their tax years,
 * workplace pensions, the Self Assessment registration and sources of
 * income, links to other clients, other names, and partners, members and
 * trustees. References are checked as they are typed and kept, with a
 * note, when they don't pass.
 */
import { useMemo, useState, type ReactNode } from 'react'
import {
  DECLARATION_STATUSES,
  DECLARATION_STATUS_LABELS,
  FILING_ROUTES,
  FILING_ROUTE_LABELS,
  INCOME_SOURCE_KINDS,
  INCOME_SOURCE_LABELS,
  LINK_KINDS,
  LINK_KIND_LABELS,
  MEMBER_KIND_LABELS,
  OTHER_NAME_KINDS,
  OTHER_NAME_KIND_LABELS,
  PAYROLL_FREQUENCIES,
  PAYROLL_FREQUENCY_LABELS,
  PAYROLL_STATUSES,
  PAYROLL_STATUS_LABELS,
  PENSION_PROVIDERS,
  RTI_STATUSES,
  RTI_STATUS_LABELS,
  SA_STATUSES,
  SA_STATUS_LABELS,
  SYMMETRIC_LINKS,
  emailProblem,
  linkStatement,
  normaliseTaxYear,
  phoneProblem,
  taxYearOn,
  type ClientContact,
  type ClientLink,
  type ClientMember,
  type DeclarationStatus,
  type FilingRoute,
  type IncomeSource,
  type IncomeSourceKind,
  type LinkKind,
  type MemberKind,
  type OtherName,
  type OtherNameKind,
  type PayrollFrequency,
  type PayrollScheme,
  type PayrollStatus,
  type PayrollYear,
  type PensionScheme,
  type RtiStatus,
  type SaRegistration,
  type SaStatus
} from '@shared/contracts/clients'
import { todayInLondon } from '@shared/domain/dates'
import { payeReferenceProblem, taxYearProblem, validateLinkInput } from '@shared/domain/registers'
import { checkAccountsOfficeReference, checkLetterCode, checkNino, checkPayeReference, checkUtr, formatAccountsOfficeReference, formatUtr } from '@shared/domain/references'
import { Checkbox, DateInput, Field, MoneyInput, RadioCards, Select, TextArea, TextInput, Toggle, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import { ClientPicker, ReferenceField, SealedField } from '../kit/fields'
import { useFormErrors, type FormErrors } from '../kit/form'
import { CLIENT_QUERIES, FormDialog, Pair } from '../kit/ui'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))
const t = (s: string): string | null => s.trim() || null
const useToday = (): string => useMemo(() => todayInLondon(), [])

/** The remove button's question and call, shared by every register dialog. */
function useRemove(
  form: FormErrors,
  onClose: () => void,
  run: (done: () => void, fail: (e: unknown) => void) => void
): (question: { title: string; body: ReactNode; confirmLabel: string; done: string }) => Promise<void> {
  const confirm = useConfirm()
  return async (q) => {
    const ok = await confirm({ title: q.title, body: q.body, confirmLabel: q.confirmLabel, tone: 'danger' })
    if (!ok) return
    run(
      () => {
        toast.success(q.done)
        onClose()
      },
      (e) => form.fail(e)
    )
  }
}

// ── PAYE schemes ────────────────────────────────────────────────────────────

export function PayrollSchemeDialog({ clientId, scheme, contacts, onClose }: { clientId: number; scheme: PayrollScheme | null; contacts: readonly ClientContact[]; onClose: () => void }): JSX.Element {
  const [paye, setPaye] = useState(scheme?.payeReference ?? '')
  const [ao, setAo] = useState(scheme?.accountsOfficeRef ?? '')
  const [frequency, setFrequency] = useState<PayrollFrequency | ''>(scheme?.frequency ?? '')
  const [status, setStatus] = useState<PayrollStatus>(scheme?.status ?? 'running')
  const [contactId, setContactId] = useState<string>(scheme?.payrollContact ? String(scheme.payrollContact.id) : '')
  const [cis, setCis] = useState(scheme?.cisContractor ?? false)
  const [notes, setNotes] = useState(scheme?.notes ?? '')
  const [missing, setMissing] = useState<string | null>(null)
  const form = useFormErrors()
  const save = useApiMutation('clients.savePayrollScheme', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removePayrollScheme', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => scheme && remove.mutate({ id: scheme.id }, { onSuccess: done, onError: fail }))

  const submit = (): void => {
    const problem = payeReferenceProblem(paye)
    if (problem) {
      setMissing(problem.message)
      return
    }
    const values = { payeReference: paye.trim(), accountsOfficeRef: t(ao), frequency: frequency || null, status, payrollContactId: contactId ? Number(contactId) : null, cisContractor: cis, notes: t(notes) }
    save.mutate(scheme ? { clientId, id: scheme.id, values } : { clientId, values }, {
      onSuccess: (s) => {
        toast.success(scheme ? `PAYE scheme ${s.payeReference} saved` : `PAYE scheme ${s.payeReference} added`)
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={scheme ? `PAYE scheme ${scheme.payeReference}` : 'Add a PAYE scheme'}
      what="add or change PAYE schemes"
      description="The employer’s references with HMRC, and how the payroll runs. Add a line for each tax year once it is saved."
      size="lg"
      saveLabel={scheme ? 'Save scheme' : 'Add scheme'}
      saving={save.isPending}
      onSave={submit}
      onRemove={scheme ? () => void ask({ title: `Remove PAYE scheme ${scheme.payeReference}?`, body: `Its ${scheme.years.length === 1 ? 'tax year goes' : 'tax years go'} with it.`, confirmLabel: 'Remove scheme', done: 'PAYE scheme removed' }) : undefined}
      removeLabel="Remove scheme"
      removing={remove.isPending}
      problem={form.problem}
    >
      <Pair>
        <ReferenceField
          label="Employer PAYE reference"
          optional={false}
          value={paye}
          onChange={(v) => {
            setPaye(v)
            setMissing(null)
            form.clear('payeReference')
          }}
          check={checkPayeReference}
          shape="A 3-digit office number, a slash, then letters and digits: 123/AB45678"
          error={missing ?? form.errors.payeReference ?? null}
          autoFocus
        />
        <ReferenceField
          label="Accounts Office reference"
          value={ao}
          onChange={(v) => {
            setAo(v)
            form.clear('accountsOfficeRef')
          }}
          check={checkAccountsOfficeReference}
          format={formatAccountsOfficeReference}
          shape="13 characters, like 123PA00123456"
          error={form.errors.accountsOfficeRef ?? null}
        />
      </Pair>
      <Pair>
        <Field label="Where it stands">
          <Select value={status} onChange={setStatus} options={options(PAYROLL_STATUSES, PAYROLL_STATUS_LABELS)} />
        </Field>
        <Field label="Pay frequency" optional>
          <Select value={frequency} onChange={setFrequency} options={options(PAYROLL_FREQUENCIES, PAYROLL_FREQUENCY_LABELS)} placeholder="Not set" />
        </Field>
      </Pair>
      <Pair>
        <Field label="Payroll contact" optional hint={contacts.length ? 'One of the client’s contacts' : 'Add the client’s contacts on the Contacts tab'} error={form.errors.payrollContactId ?? null}>
          <Select value={contactId} onChange={setContactId} options={contacts.map((c) => ({ value: String(c.id), label: c.name }))} placeholder="Nobody chosen" disabled={contacts.length === 0} />
        </Field>
        <div className="sm:pt-6">
          <Checkbox checked={cis} onChange={setCis} label="Also a CIS contractor" description="Construction Industry Scheme returns under this reference" />
        </div>
      </Pair>
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />
      </Field>
    </FormDialog>
  )
}

export function PayrollYearDialog({ scheme, year, onClose }: { scheme: PayrollScheme; year: PayrollYear | null; onClose: () => void }): JSX.Element {
  const today = useToday()
  const suggested = useMemo(() => {
    const now = taxYearOn(today)
    return scheme.years.some((y) => y.taxYear === now) ? '' : now
  }, [scheme.years, today])
  const [taxYear, setTaxYear] = useState(year?.taxYear ?? suggested)
  const [employees, setEmployees] = useState(year?.employees?.toString() ?? '')
  const [subs, setSubs] = useState(year?.cisSubcontractors?.toString() ?? '')
  const [rti, setRti] = useState<RtiStatus | ''>(year?.rtiStatus ?? '')
  const [file, setFile] = useState(year?.payrollFile ?? '')
  const [notes, setNotes] = useState(year?.notes ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const save = useApiMutation('clients.savePayrollYear', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removePayrollYear', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => year && remove.mutate({ id: year.id }, { onSuccess: done, onError: fail }))
  const count = (s: string): number | null | 'bad' => (s.trim() === '' ? null : /^\d+$/.test(s.trim()) ? Number(s.trim()) : 'bad')

  const submit = (): void => {
    const problems: Record<string, string> = {}
    const ty = normaliseTaxYear(taxYear)
    const yearProblem = taxYearProblem(ty)
    if (yearProblem) problems[yearProblem.field] = yearProblem.message
    const e = count(employees)
    if (e === 'bad') problems.employees = 'The number of employees is a whole number.'
    const s = count(subs)
    if (s === 'bad') problems.cisSubcontractors = 'The number of subcontractors is a whole number.'
    setLocal(problems)
    if (Object.keys(problems).length || !ty || e === 'bad' || s === 'bad') return
    const values = { taxYear: ty, employees: e, cisSubcontractors: s, rtiStatus: rti || null, payrollFile: t(file), notes: t(notes) }
    save.mutate(year ? { id: year.id, values } : { schemeId: scheme.id, values }, {
      onSuccess: (y) => {
        toast.success(`${y.taxYear} saved`)
        onClose()
      },
      onError: (err) => form.fail(err)
    })
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null

  return (
    <FormDialog
      open
      onClose={onClose}
      title={year ? `${year.taxYear} on ${scheme.payeReference}` : `A tax year on ${scheme.payeReference}`}
      what="add or change payroll tax years"
      saveLabel={year ? 'Save tax year' : 'Add tax year'}
      saving={save.isPending}
      onSave={submit}
      onRemove={year ? () => void ask({ title: `Remove ${year.taxYear}?`, body: `The line for ${year.taxYear} goes from PAYE scheme ${scheme.payeReference}.`, confirmLabel: 'Remove tax year', done: `${year.taxYear} removed` }) : undefined}
      removeLabel="Remove tax year"
      removing={remove.isPending}
      problem={form.problem}
    >
      <Pair>
        <Field label="Tax year" hint="From 6 April, like 2025-26" error={err('taxYear')}>
          <TextInput value={taxYear} onChange={(e) => setTaxYear(e.target.value)} className="tabular" autoFocus autoComplete="off" />
        </Field>
        <Field label="RTI submissions" optional>
          <Select value={rti} onChange={setRti} options={options(RTI_STATUSES, RTI_STATUS_LABELS)} placeholder="Not set" />
        </Field>
      </Pair>
      <Pair>
        <Field label="Employees" optional error={err('employees')}>
          <TextInput inputMode="numeric" value={employees} onChange={(e) => setEmployees(e.target.value)} className="tabular" autoComplete="off" />
        </Field>
        <Field label="CIS subcontractors" optional error={err('cisSubcontractors')}>
          <TextInput inputMode="numeric" value={subs} onChange={(e) => setSubs(e.target.value)} className="tabular" autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Where the payroll is kept" optional hint="The software or file for this year">
        <TextInput value={file} onChange={(e) => setFile(e.target.value)} autoComplete="off" />
      </Field>
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
    </FormDialog>
  )
}

// ── Workplace pensions ──────────────────────────────────────────────────────

export function PensionDialog({ clientId, pension, onClose }: { clientId: number; pension: PensionScheme | null; onClose: () => void }): JSX.Element {
  const today = useToday()
  const [provider, setProvider] = useState(pension?.provider ?? '')
  const [letter, setLetter] = useState(pension?.letterCode ?? '')
  const [duties, setDuties] = useState<string | null>(pension?.dutiesStartDate ?? null)
  const [declared, setDeclared] = useState<string | null>(pension?.declarationDate ?? null)
  const [status, setStatus] = useState<DeclarationStatus | ''>(pension?.declarationStatus ?? '')
  const [paid, setPaid] = useState<string | null>(pension?.lastPaymentDate ?? null)
  const [notes, setNotes] = useState(pension?.notes ?? '')
  const form = useFormErrors()
  const save = useApiMutation('clients.savePension', { invalidates: [...CLIENT_QUERIES] })
  const remove = useApiMutation('clients.removePension', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => pension && remove.mutate({ id: pension.id }, { onSuccess: done, onError: fail }))

  const submit = (): void => {
    const values = { provider: t(provider), letterCode: t(letter), dutiesStartDate: duties, declarationDate: declared, declarationStatus: status || null, lastPaymentDate: paid, notes: t(notes) }
    save.mutate(pension ? { clientId, id: pension.id, values } : { clientId, values }, {
      onSuccess: () => {
        toast.success(pension ? 'Workplace pension saved' : 'Workplace pension added')
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={pension ? `Workplace pension${pension.provider ? ` with ${pension.provider}` : ''}` : 'Add a workplace pension'}
      what="add or change workplace pensions"
      description="The re-declaration of compliance is due within five months of each third anniversary of the duties start date; the deadlines follow this date."
      size="lg"
      saveLabel={pension ? 'Save pension' : 'Add pension'}
      saving={save.isPending}
      onSave={submit}
      onRemove={pension ? () => void ask({ title: 'Remove this workplace pension?', body: 'The re-declaration deadlines worked out from its duties start date are set aside.', confirmLabel: 'Remove pension', done: 'Workplace pension removed' }) : undefined}
      removeLabel="Remove pension"
      removing={remove.isPending}
      problem={form.problem}
    >
      <Pair>
        <Field label="Provider" optional>
          <TextInput value={provider} onChange={(e) => setProvider(e.target.value)} list="pension-providers" autoFocus autoComplete="off" />
          <datalist id="pension-providers">
            {PENSION_PROVIDERS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </Field>
        <ReferenceField
          label="The Pensions Regulator letter code"
          value={letter}
          onChange={(v) => {
            setLetter(v)
            form.clear('letterCode')
          }}
          check={checkLetterCode}
          shape="10 digits, one per employer"
          error={form.errors.letterCode ?? null}
        />
      </Pair>
      <Pair>
        <Field label="Duties start date" optional hint="The staging date; re-declarations are worked out from it" error={form.errors.dutiesStartDate ?? null}>
          <DateInput value={duties} onChange={setDuties} />
        </Field>
        <Field label="Last payment to the scheme" optional error={form.errors.lastPaymentDate ?? null}>
          <DateInput value={paid} onChange={setPaid} max={today} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Latest declaration" optional>
          <Select value={status} onChange={setStatus} options={options(DECLARATION_STATUSES, DECLARATION_STATUS_LABELS)} placeholder="Not set" />
        </Field>
        <Field label="Declared on" optional error={form.errors.declarationDate ?? null}>
          <DateInput value={declared} onChange={setDeclared} max={today} />
        </Field>
      </Pair>
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
    </FormDialog>
  )
}

// ── Self Assessment ─────────────────────────────────────────────────────────

export function SaDialog({ clientId, sa, onClose }: { clientId: number; sa: SaRegistration | null; onClose: () => void }): JSX.Element {
  const today = useToday()
  const [utr, setUtr] = useState(sa?.utr ?? '')
  const [status, setStatus] = useState<SaStatus>(sa?.status ?? 'registered')
  const [registeredOn, setRegisteredOn] = useState<string | null>(sa?.registeredOn ?? null)
  const [trade, setTrade] = useState(sa?.businessDescription ?? '')
  const [routes, setRoutes] = useState<FilingRoute[]>(sa?.filingRoutes ?? [])
  const [first, setFirst] = useState(sa?.firstYearOnFile ?? '')
  const [last, setLast] = useState(sa?.lastYearOnFile ?? '')
  const [notes, setNotes] = useState(sa?.notes ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const save = useApiMutation('clients.saveSaRegistration', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removeSaRegistration', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => remove.mutate({ clientId }, { onSuccess: done, onError: fail }))

  const submit = (): void => {
    const problems: Record<string, string> = {}
    const f = first.trim() ? normaliseTaxYear(first) : null
    if (first.trim() && !f) problems.firstYearOnFile = 'The first year on file should be a tax year, like 2019-20.'
    const l = last.trim() ? normaliseTaxYear(last) : null
    if (last.trim() && !l) problems.lastYearOnFile = 'The last year on file should be a tax year, like 2025-26.'
    setLocal(problems)
    if (Object.keys(problems).length) return
    save.mutate(
      { clientId, values: { utr: t(utr), status, registeredOn, businessDescription: t(trade), filingRoutes: routes, firstYearOnFile: f, lastYearOnFile: l, notes: t(notes) } },
      {
        onSuccess: () => {
          toast.success('Self Assessment registration saved')
          onClose()
        },
        onError: (e) => form.fail(e)
      }
    )
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null

  return (
    <FormDialog
      open
      onClose={onClose}
      title="Self Assessment registration"
      what="change Self Assessment registrations"
      size="lg"
      saveLabel="Save registration"
      saving={save.isPending}
      onSave={submit}
      onRemove={sa ? () => void ask({ title: 'Remove the Self Assessment registration?', body: 'The sources of income stay on file.', confirmLabel: 'Remove registration', done: 'Registration removed' }) : undefined}
      removeLabel="Remove registration"
      removing={remove.isPending}
      problem={form.problem}
    >
      <Pair>
        <ReferenceField
          label="UTR"
          value={utr}
          onChange={(v) => {
            setUtr(v)
            form.clear('utr')
          }}
          check={checkUtr}
          format={formatUtr}
          shape="10 digits"
          error={form.errors.utr ?? null}
          autoFocus
        />
        <Field label="Where it stands">
          <Select value={status} onChange={setStatus} options={options(SA_STATUSES, SA_STATUS_LABELS)} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Registered on" optional error={err('registeredOn')}>
          <DateInput value={registeredOn} onChange={setRegisteredOn} max={today} />
        </Field>
        <Field label="The trade, in a few words" optional hint="For a sole trader or a partner">
          <TextInput value={trade} onChange={(e) => setTrade(e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-[13px] font-medium text-fg">How the return is filed</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {FILING_ROUTES.map((r) => (
            <Checkbox key={r} checked={routes.includes(r)} onChange={(on) => setRoutes((x) => (on ? [...x, r] : x.filter((y) => y !== r)))} label={FILING_ROUTE_LABELS[r]} />
          ))}
        </div>
      </fieldset>
      <Pair>
        <Field label="First year on file" optional hint="Like 2019-20" error={err('firstYearOnFile')}>
          <TextInput value={first} onChange={(e) => setFirst(e.target.value)} className="tabular" autoComplete="off" />
        </Field>
        <Field label="Last year on file" optional hint="Like 2025-26" error={err('lastYearOnFile')}>
          <TextInput value={last} onChange={(e) => setLast(e.target.value)} className="tabular" autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
    </FormDialog>
  )
}

export function IncomeSourceDialog({ clientId, source, onClose }: { clientId: number; source: IncomeSource | null; onClose: () => void }): JSX.Element {
  const [kind, setKind] = useState<IncomeSourceKind | ''>(source?.kind ?? '')
  const [detail, setDetail] = useState(source?.detail ?? '')
  const [active, setActive] = useState(source?.active ?? true)
  const [notes, setNotes] = useState(source?.notes ?? '')
  const [missing, setMissing] = useState<string | null>(null)
  const form = useFormErrors()
  const save = useApiMutation('clients.saveIncomeSource', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removeIncomeSource', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => source && remove.mutate({ id: source.id }, { onSuccess: done, onError: fail }))

  const submit = (): void => {
    if (!kind) {
      setMissing('Choose the kind of income.')
      return
    }
    const values = { kind, detail: t(detail), active, notes: t(notes) }
    save.mutate(source ? { clientId, id: source.id, values } : { clientId, values }, {
      onSuccess: () => {
        toast.success(source ? 'Source of income saved' : 'Source of income added')
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={source ? INCOME_SOURCE_LABELS[source.kind] : 'Add a source of income'}
      what="add or change sources of income"
      saveLabel={source ? 'Save' : 'Add source'}
      saving={save.isPending}
      onSave={submit}
      onRemove={source ? () => void ask({ title: 'Remove this source of income?', body: 'To keep it on file, mark it as ended instead.', confirmLabel: 'Remove', done: 'Source of income removed' }) : undefined}
      removing={remove.isPending}
      problem={form.problem}
    >
      <Field label="Kind of income" error={missing ?? form.errors.kind ?? null}>
        <Select
          value={kind}
          onChange={(k) => {
            setKind(k)
            setMissing(null)
          }}
          options={options(INCOME_SOURCE_KINDS, INCOME_SOURCE_LABELS)}
          placeholder="Choose…"
          autoFocus
        />
      </Field>
      <Field label="Which one" optional hint="The property, the trade, the employer" error={form.errors.detail ?? null}>
        <TextInput value={detail} onChange={(e) => setDetail(e.target.value)} autoComplete="off" />
      </Field>
      <Toggle label="Still has this income" checked={active} onChange={setActive} />
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
    </FormDialog>
  )
}

// ── Links between clients ───────────────────────────────────────────────────

export function LinkDialog({ clientId, clientName, link, onClose }: { clientId: number; clientName: string; link: ClientLink | null; onClose: () => void }): JSX.Element {
  const [other, setOther] = useState<{ id: number; name: string; code: string } | null>(link ? { id: link.other.id, name: link.other.name ?? `Client ${link.other.code}`, code: link.other.code } : null)
  const [kind, setKind] = useState<LinkKind | ''>(link?.kind ?? '')
  const [direction, setDirection] = useState<'outgoing' | 'incoming'>(link?.direction ?? 'outgoing')
  const [basis, setBasis] = useState(link?.basis ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const save = useApiMutation('clients.saveLink', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removeLink', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => link && remove.mutate({ clientId, id: link.id }, { onSuccess: done, onError: fail }))
  const symmetric = kind !== '' && SYMMETRIC_LINKS.has(kind)

  const submit = (): void => {
    const problems: Record<string, string> = {}
    for (const p of validateLinkInput({ otherClientId: other?.id ?? null, kind })) problems[p.field] = p.message
    setLocal(problems)
    if (!other || !kind) return
    const values = { otherClientId: other.id, kind, direction: symmetric ? ('outgoing' as const) : direction, basis: t(basis) }
    save.mutate(link ? { clientId, id: link.id, values } : { clientId, values }, {
      onSuccess: (l) => {
        toast.success(l.sentence)
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null
  const otherName = other?.name ?? 'the other client'

  return (
    <FormDialog
      open
      onClose={onClose}
      title={link ? 'Change the link' : 'Link to another client'}
      what="link clients or change their links"
      description="A link shows on both clients’ files."
      size="lg"
      saveLabel={link ? 'Save link' : 'Add link'}
      saving={save.isPending}
      onSave={submit}
      onRemove={link ? () => void ask({ title: 'Remove this link?', body: `${link.sentence}. It goes from both clients’ files.`, confirmLabel: 'Remove link', done: 'Link removed' }) : undefined}
      removeLabel="Remove link"
      removing={remove.isPending}
      problem={form.problem}
    >
      <ClientPicker
        label="The other client"
        value={other}
        onChange={(c) => {
          setOther(c)
          setLocal({})
        }}
        excludeId={clientId}
        error={err('otherClientId')}
      />
      <Field label="How they are linked" error={err('kind')}>
        <Select
          value={kind}
          onChange={(k) => {
            setKind(k)
            setLocal({})
          }}
          options={options(LINK_KINDS, LINK_KIND_LABELS)}
          placeholder="Choose…"
        />
      </Field>
      {kind !== '' && !symmetric && (
        <div>
          <p id="link-direction" className="mb-2 text-[13px] font-medium text-fg">
            Which way round
          </p>
          <RadioCards
            labelledBy="link-direction"
            columns={2}
            value={direction}
            onChange={setDirection}
            options={[
              { value: 'outgoing', label: linkStatement(kind, clientName, otherName) },
              { value: 'incoming', label: linkStatement(kind, otherName, clientName) }
            ]}
          />
        </div>
      )}
      {kind !== '' && symmetric && <p className="text-[13px] text-fg-muted">{linkStatement(kind, clientName, otherName)}.</p>}
      <Field label="How we know" optional hint="A Companies House appointment, the share register, the client told us">
        <TextInput value={basis} onChange={(e) => setBasis(e.target.value)} autoComplete="off" />
      </Field>
    </FormDialog>
  )
}

// ── Other names ─────────────────────────────────────────────────────────────

export function OtherNameDialog({ clientId, name, onClose }: { clientId: number; name: OtherName | null; onClose: () => void }): JSX.Element {
  const [text, setText] = useState(name?.name ?? '')
  const [kind, setKind] = useState<OtherNameKind>(name?.kind ?? 'trading_as')
  const [missing, setMissing] = useState<string | null>(null)
  const form = useFormErrors()
  const save = useApiMutation('clients.saveOtherName', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removeOtherName', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => name && remove.mutate({ id: name.id }, { onSuccess: done, onError: fail }))
  const submit = (): void => {
    if (!text.trim()) {
      setMissing('Write the other name.')
      return
    }
    const values = { name: text.trim(), kind }
    save.mutate(name ? { clientId, id: name.id, values } : { clientId, values }, {
      onSuccess: (n) => {
        toast.success(`${n.name} saved`)
        onClose()
      },
      onError: (e) => form.fail(e)
    })
  }
  return (
    <FormDialog
      open
      onClose={onClose}
      title={name ? `Edit ${name.name}` : 'Add another name'}
      what="add or change other names"
      description="Search, Go to… and every client picker find the client by it."
      saveLabel={name ? 'Save name' : 'Add name'}
      saving={save.isPending}
      onSave={submit}
      onRemove={name ? () => void ask({ title: `Remove ${name.name}?`, body: 'Searches stop finding the client by this name.', confirmLabel: 'Remove name', done: 'Name removed' }) : undefined}
      removeLabel="Remove name"
      removing={remove.isPending}
      problem={form.problem}
    >
      <Field label="Name" error={missing ?? form.errors.name ?? null}>
        <TextInput
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setMissing(null)
            form.clear('name')
          }}
          autoFocus
          autoComplete="off"
        />
      </Field>
      <Field label="What kind of name">
        <Select value={kind} onChange={setKind} options={options(OTHER_NAME_KINDS, OTHER_NAME_KIND_LABELS)} />
      </Field>
    </FormDialog>
  )
}

// ── Partners, members and trustees ──────────────────────────────────────────

export function MemberDialog({ clientId, kinds, member, onClose }: { clientId: number; kinds: readonly MemberKind[]; member: ClientMember | null; onClose: () => void }): JSX.Element {
  const today = useToday()
  const choices = member && !kinds.includes(member.kind) ? [...kinds, member.kind] : kinds
  const [kind, setKind] = useState<MemberKind>(member?.kind ?? choices[0] ?? 'partner')
  const [name, setName] = useState(member?.name ?? '')
  const [utr, setUtr] = useState(member?.utr ?? '')
  const [nino, setNino] = useState<string | null | undefined>(member?.nino.set ? undefined : '')
  const [dob, setDob] = useState<string | null>(member?.dateOfBirth ?? null)
  const [share, setShare] = useState(member?.sharePercent?.toString() ?? '')
  const [capital, setCapital] = useState<number | null>(member?.capitalPence ?? null)
  const [capitalProblem, setCapitalProblem] = useState<string | null>(null)
  const [appointed, setAppointed] = useState<string | null>(member?.appointedOn ?? null)
  const [resigned, setResigned] = useState<string | null>(member?.resignedOn ?? null)
  const [email, setEmail] = useState(member?.email ?? '')
  const [phone, setPhone] = useState(member?.phone ?? '')
  const [notes, setNotes] = useState(member?.notes ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const save = useApiMutation('clients.saveMember', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removeMember', { invalidates: CLIENT_QUERIES })
  const ask = useRemove(form, onClose, (done, fail) => member && remove.mutate({ id: member.id }, { onSuccess: done, onError: fail }))
  const showsShare = kind !== 'trustee' && kind !== 'settlor' && kind !== 'protector'

  const submit = (): void => {
    const problems: Record<string, string> = {}
    if (!name.trim()) problems.name = 'Enter their name.'
    if (share.trim() && !/^\d{1,3}(\.\d{1,2})?$/.test(share.replace('%', '').trim())) problems.sharePercent = 'Their share is a percentage from 0 to 100, to two decimal places.'
    const e = emailProblem(email)
    if (e) problems.email = e
    const p = phoneProblem(phone)
    if (p) problems.phone = p
    setLocal(problems)
    if (Object.keys(problems).length || capitalProblem) return
    const values = {
      kind,
      name: name.trim(),
      utr: t(utr),
      ...(nino === undefined ? {} : { nino: nino === null ? null : t(nino) }),
      dateOfBirth: dob,
      sharePercent: share.trim() ? Number(share.replace('%', '').trim()) : null,
      capitalPence: capital,
      appointedOn: appointed,
      resignedOn: resigned,
      email: t(email),
      phone: t(phone),
      notes: t(notes)
    }
    save.mutate(member ? { clientId, id: member.id, values } : { clientId, values }, {
      onSuccess: (m) => {
        toast.success(member ? `${m.name} saved` : `${m.name} added`)
        onClose()
      },
      onError: (error) => form.fail(error)
    })
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null

  return (
    <FormDialog
      open
      onClose={onClose}
      title={member ? `Edit ${member.name}` : `Add ${MEMBER_KIND_LABELS[kind].toLowerCase()}`}
      what="add or change the people on a client’s file"
      size="lg"
      saveLabel={member ? 'Save' : 'Add'}
      saving={save.isPending}
      onSave={submit}
      onRemove={member ? () => void ask({ title: `Remove ${member.name}?`, body: 'To keep them on file, give the date they left instead.', confirmLabel: 'Remove', done: `${member.name} removed` }) : undefined}
      removing={remove.isPending}
      problem={form.problem}
    >
      <Pair>
        <Field label="Name" error={err('name')}>
          <TextInput value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" />
        </Field>
        <Field label="Role" error={err('kind')}>
          <Select value={kind} onChange={setKind} options={choices.map((k) => ({ value: k, label: MEMBER_KIND_LABELS[k] }))} />
        </Field>
      </Pair>
      <Pair>
        <ReferenceField
          label="UTR"
          value={utr}
          onChange={(v) => {
            setUtr(v)
            form.clear('utr')
          }}
          check={checkUtr}
          format={formatUtr}
          shape="10 digits"
          error={form.errors.utr ?? null}
        />
        <SealedField
          label="NI number"
          held={member?.nino.set ?? false}
          value={nino}
          onChange={(v) => {
            setNino(v)
            form.clear('nino')
          }}
          check={checkNino}
          shape="2 letters, 6 digits and a letter A to D"
          error={form.errors.nino ?? null}
        />
      </Pair>
      <Pair>
        <Field label="Date of birth" optional error={err('dateOfBirth')}>
          <DateInput value={dob} onChange={setDob} max={today} />
        </Field>
        {showsShare ? (
          <Field label="Share" optional hint="As a percentage" error={err('sharePercent')}>
            <TextInput inputMode="decimal" value={share} onChange={(e) => setShare(e.target.value)} trailing={<span aria-hidden>%</span>} className="tabular" autoComplete="off" />
          </Field>
        ) : (
          <span />
        )}
      </Pair>
      {/* A capital account can't be below zero (OD-9); one saved below zero before is shown, and saved, as it is. */}
      {showsShare && (
        <Field
          label="Capital account"
          optional
          hint={(member?.capitalPence ?? 0) < 0 ? 'Kept as saved. A new amount can’t be below zero.' : undefined}
          error={capitalProblem ?? err('capitalPence')}
        >
          <MoneyInput value={capital} onChange={setCapital} onValidityChange={setCapitalProblem} label="The capital account" />
        </Field>
      )}
      <Pair>
        <Field label="Appointed" optional error={err('appointedOn')}>
          <DateInput value={appointed} onChange={setAppointed} />
        </Field>
        <Field label="Left" optional error={err('resignedOn')}>
          <DateInput value={resigned} onChange={setResigned} max={today} min={appointed ?? undefined} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Email" optional error={err('email')}>
          <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Phone" optional error={err('phone')}>
          <TextInput type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Notes" optional>
        <TextArea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
      </Field>
    </FormDialog>
  )
}
