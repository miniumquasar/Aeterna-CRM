/**
 * One service of the practice's fee table: state and actions for
 * FeeDialogView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the intake domain.
 *
 * What is typed is held here. Saving hands the whole table back with this
 * service in it, a new one last; Remove hands it back without.
 */
import { useState } from 'react'
import { SERVICE_KINDS, type ServiceFrequency } from '@shared/domain/clients'
import type { FeeItem } from '@shared/domain/letters'
import type { SelectOption } from '@renderer/components/ui'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { useConfirm } from '@renderer/stores/confirm'

export interface FeeDialogProps {
  /** The service to change; null for a new one. */
  fee: FeeItem | null
  fees: readonly FeeItem[]
  /** Saves the table. Throws the refusal. */
  save: (fees: FeeItem[]) => Promise<void>
  saving: boolean
  onClose: () => void
}

export interface FeeDialogState {
  isNew: boolean
  form: Omit<FeeItem, 'key'>
  services: readonly SelectOption<string>[]
  /** Choosing a service names it and says how often it is usually charged, until either is changed by hand. */
  chooseService: (service: string) => void
  change: <K extends 'label' | 'about' | 'feePence' | 'on'>(field: K, value: FeeItem[K]) => void
  setFrequency: (frequency: ServiceFrequency) => void
  feeProblem: string | null
  setFeeProblem: (problem: string | null) => void
  error: string | null
  problem: string | null
  save: () => void
  saving: boolean
  remove: (() => void) | null
  onClose: () => void
}

const NEW: Omit<FeeItem, 'key'> = { service: '', label: '', about: '', frequency: 'annual', feePence: null, on: true }
const SERVICES: readonly SelectOption<string>[] = SERVICE_KINDS.map((s) => ({ value: s.key, label: s.label }))

export function useFeeDialog({ fee, fees, save, saving, onClose }: FeeDialogProps): FeeDialogState {
  const [form, setForm] = useState<Omit<FeeItem, 'key'>>(() => {
    if (!fee) return NEW
    const { key: _key, ...rest } = fee
    return rest
  })
  const [error, setError] = useState<string | null>(null)
  const [feeProblem, setFeeProblem] = useState<string | null>(null)
  const refusals = useFormErrors()
  const confirm = useConfirm()

  const send = async (table: FeeItem[]): Promise<void> => {
    refusals.reset()
    try {
      await save(table)
    } catch (err) {
      refusals.fail(err)
    }
  }

  return {
    isNew: fee === null,
    form,
    services: SERVICES,
    chooseService: (key) => {
      const next = SERVICE_KINDS.find((s) => s.key === key)
      if (!next) return
      const was = SERVICE_KINDS.find((s) => s.key === form.service)
      const named = form.label.trim() !== '' && form.label !== was?.label
      setForm((now) => ({ ...now, service: key, ...(named ? {} : { label: next.label, frequency: next.frequency }) }))
      setError(null)
    },
    change: (field, value) => {
      setForm((now) => ({ ...now, [field]: value }))
      setError(null)
    },
    setFrequency: (frequency) => setForm((now) => ({ ...now, frequency })),
    feeProblem,
    setFeeProblem,
    error,
    problem: refusals.problem ?? refusals.errors.fees ?? null,
    save: () => {
      const label = form.label.trim()
      if (form.service === '' || label === '') return setError(form.service === '' ? 'Choose the service.' : 'Give it a name.')
      if (feeProblem) return
      const next: FeeItem = { ...form, key: fee?.key ?? crypto.randomUUID(), label, about: form.about.trim() }
      void send(fee ? fees.map((f) => (f.key === fee.key ? next : f)) : [...fees, next])
    },
    saving,
    remove:
      fee === null
        ? null
        : () => {
            void confirm({ title: `Remove “${fee.label}” from the fee table?`, body: 'Letters that were written with it keep it.', confirmLabel: 'Remove it', tone: 'danger' }).then((yes) => {
              if (yes) void send(fees.filter((f) => f.key !== fee.key))
            })
          },
    onClose
  }
}
