/**
 * The Self Assessment registration dialog behind the Registers tab: the UTR,
 * where the registration stands, how the return is filed and the years on
 * file. The UTR is checked as it is typed and kept, with a note, when it
 * doesn't pass. RegisterDialogs.tsx re-exports it, so importers are unchanged.
 */
import { useMemo, useState } from 'react'
import type { FilingRoute, SaRegistration, SaStatus } from '@shared/contracts/clients'
import { FILING_ROUTES, FILING_ROUTE_LABELS, SA_STATUSES, SA_STATUS_LABELS, normaliseTaxYear } from '@shared/domain/clients'
import { todayInLondon } from '@shared/domain/dates'
import { checkUtr, formatUtr } from '@shared/domain/references'
import { Checkbox, DateInput, Field, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReferenceField } from '../kit/fields'
import { FormDialog, Pair } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))
const t = (s: string): string | null => s.trim() || null
const useToday = (): string => useMemo(() => todayInLondon(), [])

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
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveSaRegistration', remove: 'clients.removeSaRegistration' }, onClose)

  const submit = (): void => {
    const problems: Record<string, string> = {}
    const f = first.trim() ? normaliseTaxYear(first) : null
    if (first.trim() && !f) problems.firstYearOnFile = 'The first year on file should be a tax year, like 2019-20.'
    const l = last.trim() ? normaliseTaxYear(last) : null
    if (last.trim() && !l) problems.lastYearOnFile = 'The last year on file should be a tax year, like 2025-26.'
    setLocal(problems)
    if (Object.keys(problems).length) return
    save({ clientId, values: { utr: t(utr), status, registeredOn, businessDescription: t(trade), filingRoutes: routes, firstYearOnFile: f, lastYearOnFile: l, notes: t(notes) } }, () => 'Self Assessment registration saved')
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
      saving={saving}
      onSave={submit}
      onRemove={sa ? () => void remove({ clientId }, { title: 'Remove the Self Assessment registration?', body: 'The sources of income stay on file.', confirmLabel: 'Remove registration', done: 'Registration removed' }) : undefined}
      removeLabel="Remove registration"
      removing={removing}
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
          firstFocus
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
