/**
 * The payroll dialogs behind the Registers tab: a PAYE scheme, with the
 * employer's references and how the payroll runs, and a tax year on it.
 * References are checked as they are typed and kept, with a note, when they
 * don't pass. RegisterDialogs.tsx re-exports both, so importers are unchanged.
 */
import { useMemo, useState } from 'react'
import type {
  ClientContact,
  PayrollFrequency,
  PayrollScheme,
  PayrollStatus,
  PayrollYear,
  RtiStatus
} from '@shared/contracts/clients'
import {
  PAYROLL_FREQUENCIES,
  PAYROLL_FREQUENCY_LABELS,
  PAYROLL_STATUSES,
  PAYROLL_STATUS_LABELS,
  RTI_STATUSES,
  RTI_STATUS_LABELS,
  normaliseTaxYear,
  taxYearOn
} from '@shared/domain/clients'
import { todayInLondon } from '@shared/domain/dates'
import { payeReferenceProblem, taxYearProblem } from '@shared/domain/registers'
import { checkAccountsOfficeReference, checkPayeReference, formatAccountsOfficeReference } from '@shared/domain/references'
import { Checkbox, Field, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReferenceField } from '../kit/fields'
import { FormDialog, Pair } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))
const t = (s: string): string | null => s.trim() || null
const useToday = (): string => useMemo(() => todayInLondon(), [])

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
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.savePayrollScheme', remove: 'clients.removePayrollScheme' }, onClose)

  const submit = (): void => {
    const problem = payeReferenceProblem(paye)
    if (problem) {
      setMissing(problem.message)
      return
    }
    const values = { payeReference: paye.trim(), accountsOfficeRef: t(ao), frequency: frequency || null, status, payrollContactId: contactId ? Number(contactId) : null, cisContractor: cis, notes: t(notes) }
    save(scheme ? { clientId, id: scheme.id, values } : { clientId, values }, (s) => (scheme ? `PAYE scheme ${s.payeReference} saved` : `PAYE scheme ${s.payeReference} added`))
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
      saving={saving}
      onSave={submit}
      onRemove={scheme ? () => void remove({ id: scheme.id }, { title: `Remove PAYE scheme ${scheme.payeReference}?`, body: `Its ${scheme.years.length === 1 ? 'tax year goes' : 'tax years go'} with it.`, confirmLabel: 'Remove scheme', done: 'PAYE scheme removed' }) : undefined}
      removeLabel="Remove scheme"
      removing={removing}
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
          firstFocus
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
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.savePayrollYear', remove: 'clients.removePayrollYear' }, onClose)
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
    save(year ? { id: year.id, values } : { schemeId: scheme.id, values }, (y) => `${y.taxYear} saved`)
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null

  return (
    <FormDialog
      open
      onClose={onClose}
      title={year ? `${year.taxYear} on ${scheme.payeReference}` : `A tax year on ${scheme.payeReference}`}
      what="add or change payroll tax years"
      saveLabel={year ? 'Save tax year' : 'Add tax year'}
      saving={saving}
      onSave={submit}
      onRemove={year ? () => void remove({ id: year.id }, { title: `Remove ${year.taxYear}?`, body: `The line for ${year.taxYear} goes from PAYE scheme ${scheme.payeReference}.`, confirmLabel: 'Remove tax year', done: `${year.taxYear} removed` }) : undefined}
      removeLabel="Remove tax year"
      removing={removing}
      problem={form.problem}
    >
      <Pair>
        <Field label="Tax year" hint="From 6 April, like 2025-26" error={err('taxYear')}>
          <TextInput value={taxYear} onChange={(e) => setTaxYear(e.target.value)} className="tabular" data-autofocus autoComplete="off" />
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
