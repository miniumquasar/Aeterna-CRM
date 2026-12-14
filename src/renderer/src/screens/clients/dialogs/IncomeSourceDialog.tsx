/**
 * The source of income dialog behind the Registers tab: the kind of income,
 * which one it is, whether the client still has it, and notes.
 * RegisterDialogs.tsx re-exports it, so importers are unchanged.
 */
import { useState } from 'react'
import type { IncomeSource, IncomeSourceKind } from '@shared/contracts/clients'
import { INCOME_SOURCE_KINDS, INCOME_SOURCE_LABELS } from '@shared/domain/clients'
import { Field, Select, TextArea, TextInput, Toggle } from '@renderer/components/ui'
import { FormDialog } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))
const t = (s: string): string | null => s.trim() || null

// ── Sources of income ───────────────────────────────────────────────────────

export function IncomeSourceDialog({ clientId, source, onClose }: { clientId: number; source: IncomeSource | null; onClose: () => void }): JSX.Element {
  const [kind, setKind] = useState<IncomeSourceKind | ''>(source?.kind ?? '')
  const [detail, setDetail] = useState(source?.detail ?? '')
  const [active, setActive] = useState(source?.active ?? true)
  const [notes, setNotes] = useState(source?.notes ?? '')
  const [missing, setMissing] = useState<string | null>(null)
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveIncomeSource', remove: 'clients.removeIncomeSource' }, onClose)

  const submit = (): void => {
    if (!kind) {
      setMissing('Choose the kind of income.')
      return
    }
    const values = { kind, detail: t(detail), active, notes: t(notes) }
    save(source ? { clientId, id: source.id, values } : { clientId, values }, () => (source ? 'Source of income saved' : 'Source of income added'))
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={source ? INCOME_SOURCE_LABELS[source.kind] : 'Add a source of income'}
      what="add or change sources of income"
      saveLabel={source ? 'Save' : 'Add source'}
      saving={saving}
      onSave={submit}
      onRemove={source ? () => void remove({ id: source.id }, { title: 'Remove this source of income?', body: 'To keep it on file, mark it as ended instead.', confirmLabel: 'Remove', done: 'Source of income removed' }) : undefined}
      removing={removing}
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
          data-autofocus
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
