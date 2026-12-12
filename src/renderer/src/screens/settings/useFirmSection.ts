/**
 * Settings → Firm details: state and actions for FirmSectionView.tsx, which
 * draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the auth
 * domain.
 *
 * useFirmSection() reads `firm.get`: loading, the problem with Try again, and
 * then, for someone who can't change the details, that there are none yet or
 * each group's details as they stand (FirmReadOnlyView); or, for a partner or
 * manager, the details with the key the container gives the form, so the form
 * starts afresh from whatever was saved last.
 *
 * useFirmForm(view) holds the form, which the container keys by that key:
 *  - the values typed, starting from the details saved (the country from
 *    'United Kingdom' when none is saved), and which boxes show their checks:
 *    a saved value's at once, any other once its box is left or Save is
 *    pressed;
 *  - `firm.update` for Save firm details, once firmProblem() finds nothing
 *    that stops saving, with the fields the form shows (an emptied box sent
 *    as null); its toast says whether a reference was kept with a note, a
 *    refusal that names one of the firm's fields shows on that box until it
 *    changes, and any other refusal shows as a toast;
 *  - whether anything differs from what is saved (Save waits for it), Undo
 *    changes back to what is saved, when the details were last changed, and
 *    Practice details; on a Mac, the window's close button shows its unsaved
 *    dot while anything differs (useDocumentEdited, P9.73r).
 * Save invalidates through FIRM_QUERIES. The fields and their labels come
 * from `@shared/domain/auth`; the checks and the request from FirmFields, as
 * the wizard's Firm details step uses them.
 *
 *   const s = useFirmSection()
 *   if (s.state === 'form') <FirmForm key={s.formKey} view={s.view} />
 *   // FirmForm: <FirmSectionView {...useFirmForm(view)} />
 */
import { useState } from 'react'
import type { FirmView } from '@shared/contracts/auth'
import { FIRM_FIELDS, FIRM_FIELD_LABELS, type FirmField } from '@shared/domain/auth'
import { formatInstant } from '@shared/domain/dates'
import type { Channel } from '@shared/ipc/contract'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery, type ApiCallError } from '@renderer/lib/api'
import { useDocumentEdited } from '@renderer/lib/useDocumentEdited'
import { navigate } from '@renderer/stores/router'
import { firmInput, firmProblem, firmValues, type FirmValues } from '@renderer/screens/auth/firm/FirmFields'

/** What a change to the firm's details makes stale: this section, the sign-in status (which carries the firm's name) and the app's own details. */
export const FIRM_QUERIES: readonly Channel[] = ['firm.get', 'auth.status', 'system.info']

/** One group of the firm's details, under its heading in the form and in the read-only list. */
export interface FirmGroup {
  title: string
  fields: readonly FirmField[]
}

const GROUPS: readonly FirmGroup[] = [
  { title: 'The practice', fields: ['name', 'tradingName'] },
  { title: 'Address', fields: ['addressLine1', 'addressLine2', 'town', 'county', 'postcode', 'country'] },
  { title: 'Contact', fields: ['email', 'phone', 'website'] },
  { title: 'References', fields: ['companyNumber', 'vatNumber', 'utr', 'payeRef'] }
]

/** A refusal from saving, on the box it names. */
export interface FirmServerError {
  field: FirmField
  message: string
}

/** One of the firm's details, as someone who can't change them sees it. */
export interface FirmFact {
  field: FirmField
  /** 'Firm name', 'VAT number'. */
  label: string
  /** As saved; null for one left empty ("Not given"). */
  value: string | null
}

/** One group of the firm's details, as someone who can't change them sees it. */
export interface FirmFactGroup {
  title: string
  facts: FirmFact[]
}

/** The details for someone who can't change them. */
export interface FirmReadOnlyState {
  state: 'readOnly'
  groups: FirmFactGroup[]
  /** Practice details, where the firm's other references are. */
  openPracticeDetails: () => void
}

export type FirmSectionState =
  | { state: 'loading' }
  | { state: 'error'; title: string; error: ApiCallError; retry: () => void; retrying: boolean }
  /** Someone who can't change the details, and none are saved yet. */
  | { state: 'empty' }
  | FirmReadOnlyState
  /** A partner or manager: the form, keyed by `formKey` so it starts afresh from what was saved last. */
  | { state: 'form'; view: FirmView; formKey: string }

/** Practice details has no sidebar entry; the firm's other references are reached from here. */
const openPracticeDetails = (): void => navigate('practice')

export function useFirmSection(): FirmSectionState {
  const firm = useApiQuery('firm.get', undefined)
  if (firm.isPending) return { state: 'loading' }
  if (firm.isError) return { state: 'error', title: 'The firm’s details couldn’t be loaded', error: firm.error, retry: () => void firm.refetch(), retrying: firm.isFetching }
  const view = firm.data
  if (view.canEdit) return { state: 'form', view, formKey: view.details?.updatedAt ?? 'new' }
  const d = view.details
  if (!d) return { state: 'empty' }
  return {
    state: 'readOnly',
    groups: GROUPS.map((g) => ({ title: g.title, facts: g.fields.map((f) => ({ field: f, label: FIRM_FIELD_LABELS[f], value: d[f] || null })) })),
    openPracticeDetails
  }
}

export interface FirmFormState {
  /** The groups, each drawn by FirmFields under its heading. */
  groups: readonly FirmGroup[]
  values: FirmValues
  /** A change to a box; it also clears a refusal shown on that box. */
  change: (field: FirmField, value: string) => void
  /** Boxes whose checks show. */
  touched: ReadonlySet<FirmField>
  blur: (field: FirmField) => void
  serverError: FirmServerError | null
  /** Anything differs from what is saved: Undo changes shows, and Save can be pressed. */
  dirty: boolean
  /** Undo changes: back to what is saved. */
  undo: () => void
  /** Save firm details: every box's check, then `firm.update`. */
  submit: () => void
  saving: boolean
  /** 'Last changed 3 Nov 2026, 09:00.', or 'Not saved yet.' */
  lastChanged: string
  openPracticeDetails: () => void
}

export function useFirmForm(view: FirmView): FirmFormState {
  const saved = firmValues(view.details)
  const [values, setValues] = useState<FirmValues>(saved)
  // Stored references show their notes straight away; others once a box is left.
  const [touched, setTouched] = useState<ReadonlySet<FirmField>>(() => new Set(FIRM_FIELDS.filter((f) => saved[f])))
  const [serverError, setServerError] = useState<FirmServerError | null>(null)
  const save = useApiMutation('firm.update', {
    invalidates: FIRM_QUERIES,
    onSuccess: (data) => {
      const notes = Object.keys(data.warnings).length
      if (notes) toast.warning('Firm details saved, with notes', { description: 'A reference that doesn’t pass its check is kept; check the notes beside it.' })
      else toast.success('Firm details saved')
    },
    onError: (err) => {
      if (err.field && (FIRM_FIELDS as readonly string[]).includes(err.field)) setServerError({ field: err.field as FirmField, message: err.message })
      else toast.error('The firm’s details couldn’t be saved', { description: err.message })
    }
  })

  const dirty = FIRM_FIELDS.some((f) => values[f].trim() !== saved[f].trim())
  // On a Mac, the close button's dot while the form differs from what is saved (P9.73r, M-097).
  useDocumentEdited(dirty)

  return {
    groups: GROUPS,
    values,
    change: (f, v) => {
      setValues((old) => ({ ...old, [f]: v }))
      if (serverError?.field === f) setServerError(null)
    },
    touched,
    blur: (f) => setTouched((t) => new Set(t).add(f)),
    serverError,
    dirty,
    undo: () => {
      setValues(saved)
      setServerError(null)
    },
    submit: () => {
      setTouched(new Set(FIRM_FIELDS))
      if (firmProblem(values, FIRM_FIELDS)) return
      save.mutate(firmInput(values, FIRM_FIELDS))
    },
    saving: save.isPending,
    lastChanged: view.details?.updatedAt ? `Last changed ${formatInstant(view.details.updatedAt)}.` : 'Not saved yet.',
    openPracticeDetails
  }
}
