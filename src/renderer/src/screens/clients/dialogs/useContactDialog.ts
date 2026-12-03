/**
 * One of the people at a client, opened or new: state and actions for
 * ContactDialogView.tsx, which draws what this returns (03_UI_Spec §7.1,
 * OD-2 strict). Owned by the clients domain.
 *
 * useContactDialog(props) holds:
 *  - the form as typed: the name, the role, the job title, the email, the
 *    phone and mobile, whether they are the primary contact, the Companies
 *    House personal code and identity verification, the date of birth, the
 *    address and the notes (from the contact opened, or empty, with the
 *    identity verification not known);
 *  - whether the personal code and identity verification are asked for
 *    (`identityVerificationApplies` in `@shared/domain/clients`);
 *  - the dialog's own checks (a name, and the email and phone numbers from
 *    `emailProblem` and `phoneProblem`), shown before main's refusal by the
 *    field it names, or under the fields; a change clears its field's
 *    message;
 *  - `clients.saveContact` (Add contact, or Save contact), sending the
 *    fields trimmed and an empty one as null, with its toast and closing the
 *    dialog, and `clients.removeContact` (Remove contact, after asking), with
 *    its toast and closing the dialog.
 *
 * Every change invalidates through CLIENT_QUERIES.
 *
 *   const s = useContactDialog(props)
 *   <ContactDialogView {...s} />
 */
import { useMemo, useState } from 'react'
import type { ClientContact, ContactInput, ContactRole, IdvStatus } from '@shared/contracts/clients'
import { emailProblem, identityVerificationApplies, phoneProblem } from '@shared/domain/clients'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { toast } from '@renderer/stores/toast'
import { useConfirm } from '@renderer/stores/confirm'
import { useApiMutation } from '@renderer/lib/api'
import { useFormErrors } from '../kit/form'
import { CLIENT_QUERIES } from '../kit/ui'

export interface ContactDialogProps {
  clientId: number
  /** The contact opened, or null to add one. */
  contact: ClientContact | null
  onClose: () => void
}

/** The contact as typed. */
export interface ContactDraft {
  name: string
  role: ContactRole
  position: string
  email: string
  phone: string
  mobile: string
  isPrimary: boolean
  chPersonalCode: string
  idvStatus: IdvStatus
  dateOfBirth: CivilDate | null
  line1: string
  town: string
  postcode: string
  notes: string
}

/** What ContactDialogView draws, and what it calls back. */
export interface ContactDialogState {
  /** The contact opened, or null to add one. */
  contact: ClientContact | null
  /** Cancel: close the dialog. */
  onClose: () => void
  /** The form as typed. */
  v: ContactDraft
  /** Change one value, clearing that field's message and the problem under the fields. */
  set: <K extends keyof ContactDraft>(key: K, value: ContactDraft[K]) => void
  /** The message to show under a field: the dialog's own check first, then main's refusal. */
  err: (field: string) => string | null
  /** The personal code and identity verification are asked for. */
  asksIdentity: boolean
  /** Today in London, the latest date of birth. */
  today: CivilDate
  /** A refusal that names no field, shown under the fields. */
  problem: string | null
  saving: boolean
  /** Check the form, then add or save the contact; closes the dialog once saved. */
  submit: () => void
  removing: boolean
  /** Remove the contact opened, after asking; closes the dialog once removed. */
  remove: () => void
}

function draftOf(contact: ClientContact | null): ContactDraft {
  return {
    name: contact?.name ?? '',
    role: contact?.role ?? 'contact',
    position: contact?.position ?? '',
    email: contact?.email ?? '',
    phone: contact?.phone ?? '',
    mobile: contact?.mobile ?? '',
    isPrimary: contact?.isPrimary ?? false,
    chPersonalCode: contact?.chPersonalCode ?? '',
    idvStatus: contact?.idvStatus ?? 'unknown',
    dateOfBirth: contact?.dateOfBirth ?? null,
    line1: contact?.address.line1 ?? '',
    town: contact?.address.town ?? '',
    postcode: contact?.address.postcode ?? '',
    notes: contact?.notes ?? ''
  }
}

export function useContactDialog({ clientId, contact, onClose }: ContactDialogProps): ContactDialogState {
  const [v, setV] = useState<ContactDraft>(() => draftOf(contact))
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const confirm = useConfirm()
  const save = useApiMutation('clients.saveContact', { invalidates: CLIENT_QUERIES })
  const removeCall = useApiMutation('clients.removeContact', { invalidates: CLIENT_QUERIES })
  const today = useMemo(() => todayInLondon(), [])
  const set = <K extends keyof ContactDraft>(k: K, value: ContactDraft[K]): void => {
    setV((x) => ({ ...x, [k]: value }))
    form.clear(k)
    setLocal(({ [k]: _gone, ...rest }) => rest)
  }
  const err = (k: string): string | null => local[k] ?? form.errors[k] ?? null

  const submit = (): void => {
    const problems: Record<string, string> = {}
    if (!v.name.trim()) problems.name = 'Enter the contact’s name.'
    const e = emailProblem(v.email)
    if (e) problems.email = e
    for (const k of ['phone', 'mobile'] as const) {
      const p = phoneProblem(v[k])
      if (p) problems[k] = p
    }
    setLocal(problems)
    if (Object.keys(problems).length) return
    const t = (s: string): string | null => s.trim() || null
    const values: ContactInput = {
      name: v.name.trim(),
      role: v.role,
      position: t(v.position),
      email: t(v.email),
      phone: t(v.phone),
      mobile: t(v.mobile),
      isPrimary: v.isPrimary,
      chPersonalCode: t(v.chPersonalCode),
      idvStatus: v.idvStatus,
      dateOfBirth: v.dateOfBirth,
      address: { line1: t(v.line1), town: t(v.town), postcode: t(v.postcode) },
      notes: t(v.notes)
    }
    save.mutate(contact ? { clientId, id: contact.id, values } : { clientId, values }, {
      onSuccess: (c) => {
        toast.success(contact ? `${c.name} saved` : `${c.name} added`)
        onClose()
      },
      onError: (error) => form.fail(error)
    })
  }

  const remove = async (): Promise<void> => {
    if (!contact) return
    const ok = await confirm({ title: `Remove ${contact.name}?`, body: `${contact.name} is removed from this client’s contacts. Their past emails and notes stay where they are.`, confirmLabel: 'Remove contact', tone: 'danger' })
    if (!ok) return
    removeCall.mutate(
      { id: contact.id },
      {
        onSuccess: () => {
          toast.success(`${contact.name} removed`)
          onClose()
        },
        onError: (error) => form.fail(error)
      }
    )
  }

  return {
    contact,
    onClose,
    v,
    set,
    err,
    asksIdentity: identityVerificationApplies(v.role, v.chPersonalCode),
    today,
    problem: form.problem,
    saving: save.isPending,
    submit,
    removing: removeCall.isPending,
    remove: () => {
      void remove()
    }
  }
}
