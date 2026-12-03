/**
 * One of the people at a client, drawn: the name and role, the job title,
 * the email, the phone and mobile, the primary contact's tick box, the
 * Companies House personal code and identity verification when they are
 * asked for, the date of birth, the address and the notes; Add contact for
 * a new one, Save contact and Remove contact for one opened.
 * Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it
 * shows and does comes from useContactDialog(). Owned by the clients domain.
 */
import { CONTACT_ROLES, CONTACT_ROLE_LABELS, IDV_STATUSES, IDV_STATUS_LABELS } from '@shared/domain/clients'
import { checkPersonalCode } from '@shared/domain/references'
import { Checkbox, DateInput, Field, Select, TextArea, TextInput } from '@renderer/components/ui'
import { ReferenceField } from '../kit/fields'
import { FormDialog, Pair } from '../kit/ui'
import type { ContactDialogState } from './useContactDialog'

export type ContactDialogViewProps = ContactDialogState

const ROLE_OPTIONS = CONTACT_ROLES.map((r) => ({ value: r, label: CONTACT_ROLE_LABELS[r] }))
const IDV_OPTIONS = IDV_STATUSES.map((s) => ({ value: s, label: IDV_STATUS_LABELS[s] }))

export function ContactDialogView({ contact, onClose, v, set, err, asksIdentity, today, problem, saving, submit, removing, remove }: ContactDialogViewProps): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title={contact ? `Edit ${contact.name}` : 'Add a contact'}
      what="add or change contacts"
      size="lg"
      saveLabel={contact ? 'Save contact' : 'Add contact'}
      saving={saving}
      onSave={submit}
      onRemove={contact ? remove : undefined}
      removeLabel="Remove contact"
      removing={removing}
      problem={problem}
    >
      <Pair>
        <Field label="Name" error={err('name')}>
          <TextInput value={v.name} onChange={(e) => set('name', e.target.value)} data-autofocus autoComplete="off" />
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
      {asksIdentity && (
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
