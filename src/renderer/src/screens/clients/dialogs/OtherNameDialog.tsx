/**
 * The other-name dialog behind the Registers tab: a trading name or another
 * name the client is known by, and what kind of name it is. Search, Go to…
 * and every client picker find the client by it. RegisterDialogs.tsx
 * re-exports it, so importers are unchanged.
 */
import { useState } from 'react'
import type { OtherName, OtherNameKind } from '@shared/contracts/clients'
import { OTHER_NAME_KINDS, OTHER_NAME_KIND_LABELS } from '@shared/domain/clients'
import { Field, Select, TextInput } from '@renderer/components/ui'
import { FormDialog } from '../kit/ui'
import { useRegisterDialog } from './useRegisterDialog'

const options = <K extends string>(keys: readonly K[], labels: Record<K, string>): Array<{ value: K; label: string }> => keys.map((k) => ({ value: k, label: labels[k] }))

// ── Other names ─────────────────────────────────────────────────────────────

export function OtherNameDialog({ clientId, name, onClose }: { clientId: number; name: OtherName | null; onClose: () => void }): JSX.Element {
  const [text, setText] = useState(name?.name ?? '')
  const [kind, setKind] = useState<OtherNameKind>(name?.kind ?? 'trading_as')
  const [missing, setMissing] = useState<string | null>(null)
  const { form, save, remove, saving, removing } = useRegisterDialog({ save: 'clients.saveOtherName', remove: 'clients.removeOtherName' }, onClose)
  const submit = (): void => {
    if (!text.trim()) {
      setMissing('Write the other name.')
      return
    }
    const values = { name: text.trim(), kind }
    save(name ? { clientId, id: name.id, values } : { clientId, values }, (n) => `${n.name} saved`)
  }
  return (
    <FormDialog
      open
      onClose={onClose}
      title={name ? `Edit ${name.name}` : 'Add another name'}
      what="add or change other names"
      description="Search, Go to… and every client picker find the client by it."
      saveLabel={name ? 'Save name' : 'Add name'}
      saving={saving}
      onSave={submit}
      onRemove={name ? () => void remove({ id: name.id }, { title: `Remove ${name.name}?`, body: 'Searches stop finding the client by this name.', confirmLabel: 'Remove name', done: 'Name removed' }) : undefined}
      removeLabel="Remove name"
      removing={removing}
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
          data-autofocus
          autoComplete="off"
        />
      </Field>
      <Field label="What kind of name">
        <Select value={kind} onChange={setKind} options={options(OTHER_NAME_KINDS, OTHER_NAME_KIND_LABELS)} />
      </Field>
    </FormDialog>
  )
}
