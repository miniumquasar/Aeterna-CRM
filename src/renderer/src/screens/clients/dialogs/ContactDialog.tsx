/**
 * Adding or changing one of the people at a client: their role, how to
 * reach them, whether they are the primary contact, and for a director or
 * PSC their Companies House personal code and identity verification.
 */
import { useMemo, useState } from 'react'
import type { ClientContact, ContactInput, ContactRole, IdvStatus } from '@shared/contracts/clients'
import { CONTACT_ROLES, CONTACT_ROLE_LABELS, IDV_STATUSES, IDV_STATUS_LABELS, emailProblem, phoneProblem } from '@shared/domain/clients'
import { todayInLondon } from '@shared/domain/dates'
import { checkPersonalCode } from '@shared/domain/references'
import { Checkbox, DateInput, Field, Select, TextArea, TextInput, toast, useConfirm } from '@renderer/components/ui'
import { useApiMutation } from '@renderer/lib/api'
import { ReferenceField } from '../kit/fields'
import { useFormErrors } from '../kit/form'
import { CLIENT_QUERIES, FormDialog, Pair } from '../kit/ui'

const ROLE_OPTIONS = CONTACT_ROLES.map((r) => ({ value: r, label: CONTACT_ROLE_LABELS[r] }))
const IDV_OPTIONS = IDV_STATUSES.map((s) => ({ value: s, label: IDV_STATUS_LABELS[s] }))
const NEEDS_IDV: ReadonlySet<ContactRole> = new Set(['director', 'psc', 'secretary', 'member', 'partner'])

export function ContactDialog({ clientId, contact, onClose }: { clientId: number; contact: ClientContact | null; onClose: () => void }): JSX.Element {
  const [v, setV] = useState({
    name: contact?.name ?? '',
    role: contact?.role ?? ('contact' as ContactRole),
    position: contact?.position ?? '',
    email: contact?.email ?? '',
    phone: contact?.phone ?? '',
    mobile: contact?.mobile ?? '',
    isPrimary: contact?.isPrimary ?? false,
    chPersonalCode: contact?.chPersonalCode ?? '',
    idvStatus: contact?.idvStatus ?? ('unknown' as IdvStatus),
    dateOfBirth: contact?.dateOfBirth ?? null,
    line1: contact?.address.line1 ?? '',
    town: contact?.address.town ?? '',
    postcode: contact?.address.postcode ?? '',
    notes: contact?.notes ?? ''
  })
  const [local, setLocal] = useState<Record<string, string>>({})
  const form = useFormErrors()
  const confirm = useConfirm()
  const save = useApiMutation('clients.saveContact', { invalidates: CLIENT_QUERIES })
  const remove = useApiMutation('clients.removeContact', { invalidates: CLIENT_QUERIES })
  const today = useMemo(() => todayInLondon(), [])
  const set = <K extends keyof typeof v>(k: K, value: (typeof v)[K]): void => {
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

  const drop = async (): Promise<void> => {
    if (!contact) return
    const ok = await confirm({ title: `Remove ${contact.name}?`, body: `${contact.name} is removed from this client’s contacts. Their past emails and notes stay where they are.`, confirmLabel: 'Remove contact', tone: 'danger' })
    if (!ok) return
    remove.mutate(
      { id: contact.id },
      { onSuccess: () => {
          toast.success(`${contact.name} removed`)
          onClose()
        }, onError: (error) => form.fail(error) }
    )
  }

  return (
    <FormDialog
      open
      onClose={onClose}
      title={contact ? `Edit ${contact.name}` : 'Add a contact'}
      what="add or change contacts"
      size="lg"
      saveLabel={contact ? 'Save contact' : 'Add contact'}
      saving={save.isPending}
      onSave={submit}
      onRemove={contact ? () => void drop() : undefined}
      removeLabel="Remove contact"
      removing={remove.isPending}
      problem={form.problem}
    >
      <Pair>
        <Field label="Name" error={err('name')}>
          <TextInput value={v.name} onChange={(e) => set('name', e.target.value)} autoFocus autoComplete="off" />
        </Field>
        <Field label="Role" error={err('role')}>
          <Select value={v.role} onChange={(r) => set('role', r)} options={ROLE_OPTIONS} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Job title" optional hint="Their title at the client: Finance director" error={err('position')}>
          <TextInput value={v.position} onChange={(e) => set('position', e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Email" optional error={err('email')}>
          <TextInput type="email" value={v.email} onChange={(e) => set('email', e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <Pair>
        <Field label="Phone" optional error={err('phone')}>
          <TextInput type="tel" value={v.phone} onChange={(e) => set('phone', e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Mobile" optional error={err('mobile')}>
          <TextInput type="tel" value={v.mobile} onChange={(e) => set('mobile', e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <Checkbox
        checked={v.isPrimary}
        onChange={(on) => set('isPrimary', on)}
        label="The primary contact"
        description="Who the practice writes to first. Only one contact can be; choosing this one moves the mark."
      />
      {(NEEDS_IDV.has(v.role) || v.chPersonalCode) && (
        <Pair>
          <ReferenceField label="Companies House personal code" value={v.chPersonalCode} onChange={(x) => set('chPersonalCode', x)} check={checkPersonalCode} shape="11 letters and digits, from their identity verification" error={err('chPersonalCode')} />
          <Field label="Identity verification" error={err('idvStatus')}>
            <Select value={v.idvStatus} onChange={(s) => set('idvStatus', s)} options={IDV_OPTIONS} />
          </Field>
        </Pair>
      )}
      <Pair>
        <Field label="Date of birth" optional error={err('dateOfBirth')}>
          <DateInput value={v.dateOfBirth} onChange={(d) => set('dateOfBirth', d)} max={today} />
        </Field>
        <Field label="Postcode" optional>
          <TextInput value={v.postcode} onChange={(e) => set('postcode', e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <Pair>
        <Field label="Address" optional>
          <TextInput value={v.line1} onChange={(e) => set('line1', e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Town or city" optional>
          <TextInput value={v.town} onChange={(e) => set('town', e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
      <Field label="Notes" optional error={err('notes')}>
        <TextArea value={v.notes} onChange={(e) => set('notes', e.target.value)} rows={3} />
      </Field>
    </FormDialog>
  )
}
