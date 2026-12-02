/**
 * The first-run wizard's Firm details step: state and actions for
 * FirmStepView.tsx, which draws what this returns (03_UI_Spec §7.1, OD-2
 * strict). Owned by the auth domain.
 *
 * The channels:
 *  - `setup.status`: the firm's details if they were saved before (a restart
 *    part-way through), to start the form from;
 *  - `setup.saveFirm`: Continue, once `firmProblem()` finds nothing that
 *    stops saving, invalidating through SETUP_QUERIES; it keeps the name in
 *    the wizard's draft and goes on to the next step, and a refusal shows on
 *    the box it names, or as the step's alert line when it names none of the
 *    step's fields.
 *
 * Also here: the values (the name kept in the draft as it is typed), which
 * boxes show their checks (once left, or all of them once Continue is
 * pressed), and the two groups of fields the step asks for.
 *
 *   const s = useFirmStep({ draft, updateDraft, next })
 *   <FirmStepView {...s} />
 */
import { useState } from 'react'
import type { FirmField } from '@shared/contracts/auth'
import type { Channel } from '@shared/ipc/contract'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { firmInput, firmProblem, firmValues, type FirmValues } from '@renderer/screens/auth/firm/FirmFields'
import type { SetupStepProps } from './steps'

/** What saving the firm's details changes: whether setup is needed, the firm's name, and where the wizard is. */
export const SETUP_QUERIES: readonly Channel[] = ['auth.status', 'setup.status']

const NAME: readonly FirmField[] = ['name']
const CONTACT: readonly FirmField[] = ['addressLine1', 'town', 'postcode', 'email', 'phone']
const ALL: readonly FirmField[] = [...NAME, ...CONTACT]

export interface FirmStepState {
  /** The fields asked for first: the firm's name. */
  nameFields: readonly FirmField[]
  /** The address and contact fields, if they are to hand. */
  contactFields: readonly FirmField[]
  values: FirmValues
  /** Fields the person has left (or tried to save), whose checks now show. */
  touched: ReadonlySet<FirmField>
  /** A refusal from saving, on the field it names. */
  serverError: { field: FirmField; message: string } | null
  /** A refusal that names none of the step's fields, shown as the step's alert line. */
  formError: string | null
  /** The details are being saved. */
  saving: boolean
  change: (field: FirmField, value: string) => void
  blur: (field: FirmField) => void
  /** Continue: show every check, and save if nothing stops it. */
  submit: () => void
}

export function useFirmStep({ draft, updateDraft, next }: Pick<SetupStepProps, 'draft' | 'updateDraft' | 'next'>): FirmStepState {
  const setup = useApiQuery('setup.status', undefined)
  const [values, setValues] = useState<FirmValues>(() => firmValues(setup.data?.firm, draft.firmName))
  const [touched, setTouched] = useState<ReadonlySet<FirmField>>(new Set())
  const [serverError, setServerError] = useState<{ field: FirmField; message: string } | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const save = useApiMutation('setup.saveFirm', {
    invalidates: SETUP_QUERIES,
    onSuccess: (data) => {
      updateDraft({ firmName: data.firm?.name ?? values.name.trim() })
      next()
    },
    onError: (err) => {
      if (err.field && (ALL as readonly string[]).includes(err.field)) setServerError({ field: err.field as FirmField, message: err.message })
      else setFormError(err.message)
    }
  })

  const change = (field: FirmField, value: string): void => {
    setValues((v) => ({ ...v, [field]: value }))
    if (field === 'name') updateDraft({ firmName: value })
    if (serverError?.field === field) setServerError(null)
    setFormError(null)
  }

  const submit = (): void => {
    setTouched(new Set(ALL))
    if (firmProblem(values, ALL)) return
    save.mutate(firmInput(values, ALL))
  }

  return {
    nameFields: NAME,
    contactFields: CONTACT,
    values,
    touched,
    serverError,
    formError,
    saving: save.isPending,
    change,
    blur: (field) => setTouched((t) => new Set(t).add(field)),
    submit
  }
}
