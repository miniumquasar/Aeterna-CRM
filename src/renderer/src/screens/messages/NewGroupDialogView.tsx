/**
 * New group reminder, drawn: in its first step the group's filters, with how
 * many clients that is, and the message with its fields; in its second the
 * list of who gets it (NewGroupCheckView). Visual only (CLAUDE.md, State
 * Separation; 03_UI_Spec §7.1): everything it shows and does comes from
 * useNewGroupDialog(). Owned by the messages domain.
 */
import { ArrowLeft, ArrowRight, Send } from 'lucide-react'
import { CLIENT_STATUSES, CLIENT_STATUS_LABELS, isNoLongerStatus, type ClientStatus } from '@shared/domain/client-status'
import { CLIENT_TYPES, CLIENT_TYPE_LABELS, type ClientType } from '@shared/domain/clients'
import { COMMS_LIMITS } from '@shared/domain/comms'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { Field, FormProblem, GlassButton, GlassModal, Select, TextArea, TextInput } from '@renderer/components/ui'
import { formatCount, plural } from '@renderer/lib/format'
import { MergeFieldPicker } from '@renderer/screens/comms/kit'
import { NewGroupCheckView } from './NewGroupCheckView'
import type { NewGroupDialogState } from './useNewGroupDialog'

export interface NewGroupDialogViewProps extends NewGroupDialogState {
  /** Seconds from one email to the next. */
  seconds: number
  onClose: () => void
}

const TYPE_OPTIONS = CLIENT_TYPES.map((t) => ({ value: t, label: CLIENT_TYPE_LABELS[t] }))
const STATUS_OPTIONS = CLIENT_STATUSES.filter((s) => !isNoLongerStatus(s)).map((s) => ({ value: s, label: CLIENT_STATUS_LABELS[s] }))

export function NewGroupDialogView({ bodyRef, ...s }: NewGroupDialogViewProps): JSX.Element {
  const checking = s.step === 'check'
  return (
    <GlassModal
      open
      onClose={s.sending ? () => undefined : s.onClose}
      title={checking ? 'Who gets it' : 'New group reminder'}
      description={checking ? 'Look before you send: what has gone can’t be called back.' : 'One message to a group of clients. Each gets an email of their own, filled in from their record.'}
      size={checking ? 'xl' : 'lg'}
      closeOnBackdrop={false}
      footer={
        checking ? (
          <>
            <GlassButton key="back" variant="ghost" icon={ArrowLeft} className="mr-auto" onClick={s.back} disabled={s.sending}>
              Back to the message
            </GlassButton>
            <GlassButton key="cancel" variant="ghost" onClick={s.onClose} disabled={s.sending}>
              Cancel
            </GlassButton>
            {/* It stands where the first step's button stood, so the second click of a double-click there isn't taken for a yes here. */}
            <WriteButton key="send" variant="primary" icon={Send} loading={s.sending} disabled={!s.maySend} onClick={(e) => e.detail < 2 && s.send()} data-testid="group-send">
              {s.ticked.size === 0 ? 'Send' : `Send to ${plural(s.ticked.size, 'client')}`}
            </WriteButton>
          </>
        ) : (
          <>
            <GlassButton key="cancel" variant="ghost" onClick={s.onClose}>
              Cancel
            </GlassButton>
            <GlassButton key="check" variant="primary" icon={ArrowRight} iconPosition="end" onClick={s.check} data-testid="group-check">
              See who gets it
            </GlassButton>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <ReadOnlyNote what="send emails" />
        {checking ? <NewGroupCheckView {...s} /> : <Write {...s} bodyRef={bodyRef} />}
      </div>
      <FormProblem>{checking ? s.problem : null}</FormProblem>
    </GlassModal>
  )
}

function Write({ bodyRef, ...s }: NewGroupDialogViewProps): JSX.Element {
  const { filter, options } = s
  return (
    <>
      <Field label="Which clients" error={s.errors.filter ?? null} hint="Only those you act for now. Leave everything open for all of them.">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Which clients">
          <Select
            size="sm"
            aria-label="Service"
            value={filter.service ?? ''}
            placeholder="Any service"
            options={options.services.map((sv) => ({ value: sv.key, label: `${sv.label} (${formatCount(sv.clients)})` }))}
            onChange={(v) => s.setFilter('service', v || null)}
            className="w-56"
            data-testid="group-service"
          />
          <Select size="sm" aria-label="Type of client" value={filter.type ?? ''} placeholder="Any type" options={TYPE_OPTIONS} onChange={(v) => s.setFilter('type', (v || null) as ClientType | null)} className="w-40" />
          <Select size="sm" aria-label="Status" value={filter.status ?? ''} placeholder="Any status" options={STATUS_OPTIONS} onChange={(v) => s.setFilter('status', (v || null) as ClientStatus | null)} className="w-40" />
          <Select
            size="sm"
            aria-label="Looked after by"
            value={filter.assignee === undefined || filter.assignee === null ? '' : String(filter.assignee)}
            placeholder="Anyone looking after"
            options={[{ value: 'unassigned', label: 'Nobody yet' }, ...options.people.map((p) => ({ value: String(p.id), label: p.name }))]}
            onChange={(v) => s.setFilter('assignee', v === '' ? null : v === 'unassigned' ? v : Number(v))}
            className="w-48"
          />
          <span className="tabular text-sm font-medium text-fg" role="status" data-testid="group-size">
            {s.size === undefined ? '' : plural(s.size, 'client')}
          </span>
        </div>
      </Field>
      <Field label="Template" optional>
        <Select value={s.templateKey} placeholder="No template" options={s.templates} onChange={s.chooseTemplate} data-testid="group-template" />
      </Field>
      <Field label="Subject" required error={s.errors.subject ?? null}>
        <TextInput value={s.subject} maxLength={COMMS_LIMITS.subject} onChange={(e) => s.setSubject(e.target.value)} data-testid="group-subject" />
      </Field>
      <Field label="Message" required error={s.errors.body ?? null} hint="Fields like {client_name} are filled in for each client. One whose record can’t fill them all in gets none, and the next step says who.">
        <TextArea ref={bodyRef} value={s.body} rows={10} maxLength={COMMS_LIMITS.body} onChange={(e) => s.setBody(e.target.value)} data-testid="group-body" />
        <MergeFieldPicker onInsert={s.insert} className="w-64" />
      </Field>
    </>
  )
}
