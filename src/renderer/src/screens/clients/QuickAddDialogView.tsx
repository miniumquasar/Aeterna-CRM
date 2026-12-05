/**
 * Add a client (quick add), drawn: the name with a warning when the practice
 * already has a client of that name, the type (from the name until one is
 * chosen), the status, the code with the next one given, who looks after the
 * client, the email and phone, and the two adds. Visual only (CLAUDE.md,
 * State Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useQuickAddDialog(). Owned by the clients domain.
 */
import { ArrowUpRight } from 'lucide-react'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS } from '@shared/domain/clients'
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS } from '@shared/domain/client-status'
import { Field, GlassButton, Select, TextInput } from '@renderer/components/ui'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { PersonSelect } from './kit/fields'
import { FormDialog, Pair } from './kit/ui'
import type { QuickAddDialogState } from './useQuickAddDialog'

const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const STATUS_OPTIONS = CLIENT_STATUSES.map((s) => ({ value: s, label: CLIENT_STATUS_LABELS[s] }))

export type QuickAddDialogViewProps = QuickAddDialogState & { onClose: () => void }

export function QuickAddDialogView({
  onClose,
  name,
  status,
  code,
  email,
  phone,
  assignedToId,
  shownType,
  typeFromName,
  onName,
  onType,
  onStatus,
  onCode,
  onEmail,
  onPhone,
  onAssignedTo,
  nextCode,
  manager,
  people,
  actorName,
  twin,
  openTwin,
  error,
  problem,
  saving,
  savingAnother,
  save
}: QuickAddDialogViewProps): JSX.Element {
  return (
    <FormDialog
      open
      onClose={onClose}
      title="Add a client"
      what="add clients"
      description="The name and type are enough to start; fill in the rest on the client file."
      saveLabel="Add and open"
      saving={saving}
      onSave={() => save(false)}
      problem={problem}
      secondary={
        <WriteButton loading={savingAnother} disabled={saving} onClick={() => save(true)}>
          Add and start another
        </WriteButton>
      }
    >
      <Field label="Client name" error={error('name')} warning={twin ? `Already a client: ${twin.name} (${twin.code}).` : null}>
        <TextInput value={name} onChange={(e) => onName(e.target.value)} data-autofocus data-testid="quick-add-name" autoComplete="off" />
      </Field>
      {twin && (
        <div className="-mt-2">
          <GlassButton size="sm" variant="ghost" icon={ArrowUpRight} onClick={openTwin}>
            Open {twin.name}
          </GlassButton>
        </div>
      )}
      <Pair>
        <Field label="Type of client" hint={typeFromName ? 'From the name; change it if that’s wrong' : undefined} error={error('type')}>
          <Select value={shownType} onChange={onType} options={TYPE_OPTIONS} />
        </Field>
        <Field label="Status" error={error('status')}>
          <Select value={status} onChange={onStatus} options={STATUS_OPTIONS} />
        </Field>
      </Pair>
      <Pair>
        <Field label="Client code" optional hint={nextCode ? `Leave empty for the next code, ${nextCode}` : 'Leave empty for the next code'} error={error('code')}>
          <TextInput value={code} onChange={(e) => onCode(e.target.value)} placeholder={nextCode} className="ref-figures" autoComplete="off" />
        </Field>
        {manager ? (
          <PersonSelect label="Looked after by" value={assignedToId} onChange={onAssignedTo} people={people} error={error('assignedToId')} />
        ) : (
          <Field label="Looked after by" hint="Clients you add are yours">
            <TextInput value={actorName} readOnly aria-readonly />
          </Field>
        )}
      </Pair>
      <Pair>
        <Field label="Email" optional error={error('email')}>
          <TextInput type="email" value={email} onChange={(e) => onEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Phone" optional error={error('phone')}>
          <TextInput type="tel" value={phone} onChange={(e) => onPhone(e.target.value)} autoComplete="off" />
        </Field>
      </Pair>
    </FormDialog>
  )
}
