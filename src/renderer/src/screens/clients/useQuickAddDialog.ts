/**
 * Add a client (quick add): state and actions for QuickAddDialogView.tsx,
 * which draws what this returns (03_UI_Spec §7.1, OD-2 strict). Owned by the
 * clients domain.
 *
 * The channels:
 *  - `clients.nextCode`: the code given when none is typed;
 *  - `clients.filterOptions`: the people to choose from, read only for a
 *    manager or partner (a member of staff's clients are their own);
 *  - `clients.search`: a client the practice already has of the name typed,
 *    debounced and only from three letters;
 *  - `clients.quickAdd`: the client, from the name, type and status, with the
 *    code, email, phone and who looks after them when given. Then Add and
 *    open closes the dialog and opens the client file; Add and start another
 *    clears the form for the next one.
 *
 * The mutation invalidates through CLIENT_QUERIES.
 *
 *   const s = useQuickAddDialog(onClose)
 *   <QuickAddDialogView onClose={onClose} {...s} />
 */
import { useState } from 'react'
import type { ClientSearchResult, ClientType, PersonRef } from '@shared/contracts/clients'
import { codeProblem, emailProblem, phoneProblem, typeFromName } from '@shared/domain/clients'
import type { ClientStatus } from '@shared/domain/client-status'
import { roleAtLeast } from '@shared/domain/roles'
import { toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { useDebounced } from '@renderer/lib/hooks'
import { navigate } from '@renderer/stores/router'
import { useActor } from '@renderer/stores/session'
import { useFormErrors } from './kit/form'
import { CLIENT_QUERIES } from './kit/ui'

/** What QuickAddDialogView draws, and what it calls back. */
export interface QuickAddDialogState {
  /** The fields as typed (the code in capitals). */
  name: string
  status: ClientStatus
  code: string
  email: string
  phone: string
  assignedToId: number | null
  /** The type shown: the one chosen, or until then the one the name gives ('Alder Ltd', 'Birch LLP'). */
  shownType: ClientType
  /** The type shown came from the name, as nobody has chosen one yet. */
  typeFromName: boolean
  /** Change one field; each but the status and who looks after them clears its error as it changes. */
  onName: (value: string) => void
  onType: (value: ClientType) => void
  onStatus: (value: ClientStatus) => void
  onCode: (value: string) => void
  onEmail: (value: string) => void
  onPhone: (value: string) => void
  onAssignedTo: (id: number | null) => void
  /** The code given when none is typed, once known. */
  nextCode: string | undefined
  /** A manager or partner chooses who looks after the client; anyone else's clients are their own. */
  manager: boolean
  /** The people to choose from (a manager or partner only). */
  people: PersonRef[]
  /** The name of the person signed in, shown as who looks after a member of staff's client. */
  actorName: string
  /** A client the practice already has of the name typed. */
  twin: ClientSearchResult | undefined
  /** Close the dialog and open that client's file. */
  openTwin: () => void
  /** The error to show under a field: the dialog's own check first, then main's refusal. */
  error: (field: string) => string | null
  /** A refusal that names no field. */
  problem: string | null
  /** Add and open is under way; Add and start another is under way. */
  saving: boolean
  savingAnother: boolean
  /** Check the form, then add the client: open their file, or clear the form for another. */
  save: (another: boolean) => void
}

export function useQuickAddDialog(onClose: () => void): QuickAddDialogState {
  const actor = useActor()
  const manager = roleAtLeast(actor?.role, 'manager')
  const [name, setName] = useState('')
  const [type, setType] = useState<ClientType>('company')
  const [typeChosen, setTypeChosen] = useState(false)
  const [status, setStatus] = useState<ClientStatus>('active')
  const [code, setCode] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [assignedToId, setAssignedToId] = useState<number | null>(null)
  const [andAnother, setAndAnother] = useState(false)
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const next = useApiQuery('clients.nextCode', undefined)
  const options = useApiQuery('clients.filterOptions', undefined, { enabled: manager })
  const typed = useDebounced(name.trim(), 250)
  const twins = useApiQuery('clients.search', { query: typed, limit: 3 }, { enabled: typed.length >= 3 })
  const twin = typed.length >= 3 ? twins.data?.find((r) => r.sameName) : undefined
  const add = useApiMutation('clients.quickAdd', { invalidates: CLIENT_QUERIES })

  // Until a type is chosen, the name decides it ('Alder Ltd', 'Birch LLP').
  const guessed = typeFromName(name)
  const shownType = typeChosen ? type : (guessed ?? type)

  const save = (another: boolean): void => {
    const problems: Record<string, string> = {}
    if (!name.trim()) problems.name = 'Enter the client’s name.'
    const codeIssue = code.trim() ? codeProblem(code) : null
    if (codeIssue) problems.code = codeIssue
    const emailIssue = emailProblem(email)
    if (emailIssue) problems.email = emailIssue
    const phoneIssue = phoneProblem(phone)
    if (phoneIssue) problems.phone = phoneIssue
    setLocalErrors(problems)
    if (Object.keys(problems).length) return
    form.reset()
    setAndAnother(another)
    add.mutate(
      { name: name.trim(), type: shownType, status, code: code.trim() || null, email: email.trim() || null, phone: phone.trim() || null, ...(manager ? { assignedToId } : {}) },
      {
        onSuccess: (r) => {
          toast.success(`${r.name} added as ${r.code}`)
          if (another) {
            setName('')
            setCode('')
            setEmail('')
            setPhone('')
            setTypeChosen(false)
            setAndAnother(false)
            return
          }
          onClose()
          navigate('clientFile', { clientId: r.id })
        },
        onError: (err) => {
          setAndAnother(false)
          form.fail(err)
        }
      }
    )
  }
  const error = (field: string): string | null => localErrors[field] ?? form.errors[field] ?? null
  const change = (field: string): void => {
    form.clear(field)
    if (localErrors[field]) setLocalErrors(({ [field]: _gone, ...rest }) => rest)
  }

  return {
    name,
    status,
    code,
    email,
    phone,
    assignedToId,
    shownType,
    typeFromName: !typeChosen && Boolean(guessed),
    onName: (value) => {
      setName(value)
      change('name')
    },
    onType: (value) => {
      setType(value)
      setTypeChosen(true)
      change('type')
    },
    onStatus: setStatus,
    onCode: (value) => {
      setCode(value.toUpperCase())
      change('code')
    },
    onEmail: (value) => {
      setEmail(value)
      change('email')
    },
    onPhone: (value) => {
      setPhone(value)
      change('phone')
    },
    onAssignedTo: setAssignedToId,
    nextCode: next.data?.code,
    manager,
    people: options.data?.people ?? [],
    actorName: actor?.name ?? '',
    twin,
    openTwin: () => {
      if (!twin) return
      onClose()
      navigate('clientFile', { clientId: twin.id })
    },
    error,
    problem: form.problem,
    saving: add.isPending && !andAnother,
    savingAnother: add.isPending && andAnother,
    save
  }
}
