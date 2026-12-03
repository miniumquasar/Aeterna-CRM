/**
 * The workplace pension dialog behind the Registers tab: the provider, The
 * Pensions Regulator letter code, the duties start date the re-declaration
 * deadlines follow, and the latest declaration. The letter code is checked as
 * it is typed and kept, with a note, when it doesn't pass.
 * RegisterDialogs.tsx re-exports it, so importers are unchanged.
 */
import { useMemo, useState } from 'react'
import type { DeclarationStatus, PensionScheme } from '@shared/contracts/clients'
import { DECLARATION_STATUSES, DECLARATION_STATUS_LABELS, PENSION_PROVIDERS } from '@shared/domain/clients'
import { todayInLondon } from '@shared/domain/dates'
import { checkLetterCode } from '@shared/domain/references'
import { DateInput, Field, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReferenceField } from '../kit/fields'
import { FormDialog, Pair } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))
const t = (s: string): string | null => s.trim() || null
const useToday = (): string => useMemo(() => todayInLondon(), [])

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
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.savePension', remove: 'clients.removePension' }, onClose)

  const submit = (): void => {
    const values = { provider: t(provider), letterCode: t(letter), dutiesStartDate: duties, declarationDate: declared, declarationStatus: status || null, lastPaymentDate: paid, notes: t(notes) }
    save(pension ? { clientId, id: pension.id, values } : { clientId, values }, () => (pension ? 'Workplace pension saved' : 'Workplace pension added'))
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
      saving={saving}
      onSave={submit}
      onRemove={pension ? () => void remove({ id: pension.id }, { title: 'Remove this workplace pension?', body: 'The re-declaration deadlines worked out from its duties start date are set aside.', confirmLabel: 'Remove pension', done: 'Workplace pension removed' }) : undefined}
      removeLabel="Remove pension"
      removing={removing}
      problem={form.problem}
    >
      <Pair>
        <Field label="Provider" optional>
          <TextInput value={provider} onChange={(e) => setProvider(e.target.value)} list="pension-providers" data-autofocus autoComplete="off" />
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
