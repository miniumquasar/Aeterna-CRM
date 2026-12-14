/**
 * Recording a client's permission for the practice to hold their HMRC or
 * GOV.UK sign-in: state and actions for ConsentDialogView.tsx, which draws
 * what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the references
 * domain.
 *
 * useConsentDialog() holds the form: the date the permission was given
 * (today to start with, and never later than today), how it was given, where
 * the signed authority is filed, what it covers and notes; the dialog's own
 * check (Enter the date the client gave permission.) and the fields a
 * refusal sends the person to. Record permission runs `vault.recordConsent`,
 * invalidating through REFERENCE_QUERIES and VAULT_QUERIES, with the same
 * toast.
 *
 *   <ConsentDialogView {...useConsentDialog(props)} />
 */
import { useState } from 'react'
import type { CivilDate } from '@shared/domain/dates'
import { todayInLondon } from '@shared/domain/dates'
import { CONSENT_METHODS, CONSENT_METHOD_LABELS, type ConsentMethod } from '@shared/domain/reference-types'
import type { SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useApiMutation } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { REFERENCE_QUERIES, VAULT_QUERIES } from './kit'

export interface ConsentDialogProps {
  client: { id: number; name: string }
  onClose: () => void
}

const METHOD_OPTIONS: ReadonlyArray<SelectOption<ConsentMethod>> = CONSENT_METHODS.map((m) => ({ value: m, label: CONSENT_METHOD_LABELS[m] }))

export interface ConsentDialogState {
  /** Cancel. */
  onClose: () => void
  /** Closing the dialog, which waits while the save runs. */
  dismiss: () => void
  description: string
  /** The latest date Given on takes. */
  today: CivilDate
  givenOn: CivilDate | null
  changeGivenOn: (on: CivilDate | null) => void
  method: ConsentMethod
  setMethod: (method: ConsentMethod) => void
  methodOptions: ReadonlyArray<SelectOption<ConsentMethod>>
  evidence: string
  setEvidence: (text: string) => void
  scope: string
  setScope: (text: string) => void
  notes: string
  setNotes: (text: string) => void
  /** The dialog's check and the refusals that name a field, by field. */
  errors: Readonly<Record<string, string>>
  /** A refusal that names no field. */
  problem: string | null
  saving: boolean
  save: () => void
}

export function useConsentDialog({ client, onClose }: ConsentDialogProps): ConsentDialogState {
  const today = todayInLondon()
  const [givenOn, setGivenOn] = useState<CivilDate | null>(today)
  const [method, setMethod] = useState<ConsentMethod>('signed_agreement')
  const [evidence, setEvidence] = useState('')
  const [scope, setScope] = useState('')
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const record = useApiMutation('vault.recordConsent', { invalidates: [...REFERENCE_QUERIES, ...VAULT_QUERIES] })

  const clear = (field: string): void => {
    setErrors((e) => {
      const n = { ...e }
      delete n[field]
      return n
    })
    setProblem(null)
  }

  const save = (): void => {
    if (!givenOn) {
      setErrors({ givenOn: 'Enter the date the client gave permission.' })
      return
    }
    record.mutate(
      { clientId: client.id, givenOn, method, evidence: evidence.trim() || null, scope: scope.trim() || null, notes: notes.trim() || null },
      {
        onSuccess: () => {
          toast.success('Permission recorded', { description: `${client.name}’s government sign-in can now be stored.` })
          onClose()
        },
        onError: (err) => {
          const f = refusedField(err)
          if (f.field) setErrors({ [f.field]: f.message })
          else setProblem(f.message)
        }
      }
    )
  }

  return {
    onClose,
    dismiss: record.isPending ? () => undefined : onClose,
    description: `${client.name} has agreed in writing that the practice may hold their HMRC or GOV.UK sign-in.`,
    today,
    givenOn,
    changeGivenOn: (on) => {
      setGivenOn(on)
      clear('givenOn')
    },
    method,
    setMethod,
    methodOptions: METHOD_OPTIONS,
    evidence,
    setEvidence,
    scope,
    setScope,
    notes,
    setNotes,
    errors,
    problem,
    saving: record.isPending,
    save
  }
}
