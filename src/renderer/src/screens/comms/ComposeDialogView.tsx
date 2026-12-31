/**
 * Writing to a client, drawn: by email or by WhatsApp, with a template (or
 * Suggest one, which says why), who it goes to from the client's record and
 * contacts, the subject and message with the blanks still to fill in, and a
 * follow-up. Visual only (CLAUDE.md, State Separation; 03_UI_Spec §7.1):
 * everything it shows and does comes from useComposeForm(). Owned by the
 * comms domain.
 */
import type { ReactNode } from 'react'
import { Lightbulb, Mail, MessageCircle } from 'lucide-react'
import type { TemplateSuggestion } from '@shared/contracts/comms'
import { COMMS_LIMITS } from '@shared/domain/comms'
import { DateInput, Field, GlassBadge, GlassButton, GlassPanel, Segmented, Select, TextArea, TextInput, type BadgeTone } from '@renderer/components/ui'
import { CommsFormDialog, MergeFieldPicker, Pair } from './kit'
import type { ComposeFormState } from './useComposeDialog'

const URGENCY_TONE: Record<TemplateSuggestion['urgency'], BadgeTone> = { overdue: 'danger', due: 'warning', missing: 'info', routine: 'neutral' }
const URGENCY_LABEL: Record<TemplateSuggestion['urgency'], string> = { overdue: 'Overdue', due: 'Due soon', missing: 'Missing', routine: 'Routine' }

export interface ComposeDialogViewProps extends Omit<ComposeFormState, 'attached'> {
  /** The files that go with an email, drawn; nothing where none can. */
  attached?: ReactNode
}

export function ComposeDialogView({
  onClose,
  title,
  description,
  clientName,
  mode,
  changeMode,
  howItGoes,
  emailProblem,
  saveLabel,
  saving,
  saveDisabled,
  send,
  problem,
  what,
  errors,
  templateKey,
  templateChoices,
  chooseTemplate,
  suggesting,
  suggest,
  reason,
  suggestions,
  closeSuggestions,
  takeSuggestion,
  to,
  cc,
  changeCc,
  phone,
  subject,
  changeSubject,
  body,
  changeBody,
  bodyRef,
  insert,
  values,
  blanks,
  followUpOn,
  setFollowUpOn,
  today,
  quickFollowUps,
  attached
}: ComposeDialogViewProps): JSX.Element {
  return (
    <CommsFormDialog open onClose={onClose} title={title} description={description} size="lg" saveLabel={saveLabel} saving={saving} saveDisabled={saveDisabled} onSave={send} problem={problem} what={what} testId="compose-send">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Segmented
          label="How to send it"
          value={mode}
          onChange={changeMode}
          options={[
            { value: 'email', label: 'Email', icon: Mail },
            { value: 'whatsapp', label: 'WhatsApp', icon: MessageCircle }
          ]}
        />
        <p className="text-xs text-fg-muted">
          {howItGoes}
          {emailProblem && <span className="text-danger"> {emailProblem}</span>}
        </p>
      </div>

      <Pair>
        <Field label="Template" optional>
          <Select value={templateKey} placeholder="No template" options={templateChoices} onChange={chooseTemplate} data-testid="compose-template" />
        </Field>
        <div className="flex items-end">
          <GlassButton icon={Lightbulb} loading={suggesting} onClick={suggest} data-testid="compose-suggest">
            Suggest one
          </GlassButton>
        </div>
      </Pair>
      {reason && (
        <p className="-mt-2 text-xs text-fg-muted" role="status" data-testid="compose-reason">
          Suggested because: {reason}
        </p>
      )}
      {suggestions && (
        <GlassPanel tone="sunken" padding="sm" aria-label="Suggestions" data-testid="compose-suggestions">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium text-fg">What suits {clientName} now</p>
            <GlassButton size="sm" variant="ghost" onClick={closeSuggestions}>
              Close
            </GlassButton>
          </div>
          <ul className="hairline mt-2 flex flex-col divide-y">
            {suggestions.map((s) => (
              <li key={s.templateKey} className="flex flex-wrap items-center gap-2 py-2">
                <GlassBadge tone={URGENCY_TONE[s.urgency]} dot size="sm">
                  {URGENCY_LABEL[s.urgency]}
                </GlassBadge>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-fg">{s.templateName}</span>
                  <span className="block text-xs text-fg-muted">{s.reason}</span>
                </span>
                <GlassButton size="sm" onClick={() => takeSuggestion(s)}>
                  Use this
                </GlassButton>
              </li>
            ))}
          </ul>
        </GlassPanel>
      )}

      {mode === 'email' ? (
        <Pair>
          <Field label="To" required error={errors.to ?? null}>
            {to.options.length > 0 && <Select value={to.value} options={to.options} onChange={to.choose} data-testid="compose-to" />}
            {to.typing && <TextInput type="email" value={to.typed} placeholder="name@example.co.uk" autoComplete="off" onChange={(e) => to.setTyped(e.target.value)} data-testid="compose-to-other" />}
          </Field>
          <Field label="Cc" optional error={errors.cc ?? null} hint="Separate addresses with commas">
            <TextInput value={cc} autoComplete="off" onChange={(e) => changeCc(e.target.value)} />
          </Field>
        </Pair>
      ) : (
        <Field label="WhatsApp number" required error={errors.phone ?? null} hint="UK numbers are written in international form for you (07700 900123 becomes +44 7700 900123)">
          {phone.options.length > 0 && <Select value={phone.value} options={phone.options} onChange={phone.choose} data-testid="compose-phone" />}
          {phone.typing && <TextInput inputMode="tel" value={phone.typed} placeholder="07700 900123" autoComplete="off" onChange={(e) => phone.setTyped(e.target.value)} />}
        </Field>
      )}

      {mode === 'email' && (
        <Field label="Subject" required error={errors.subject ?? null}>
          <TextInput value={subject} maxLength={COMMS_LIMITS.subject} onChange={(e) => changeSubject(e.target.value)} data-testid="compose-subject" />
        </Field>
      )}
      <Field label="Message" required error={errors.body ?? null} hint="Fields like {client_name} are filled in from the client’s record; anything left in braces or brackets is yours to fill in.">
        <TextArea ref={bodyRef} value={body} rows={mode === 'email' ? 11 : 7} maxLength={COMMS_LIMITS.body} onChange={(e) => changeBody(e.target.value)} data-testid="compose-body" />
        <div className="flex flex-wrap items-center justify-between gap-2" data-print="hide">
          <MergeFieldPicker onInsert={insert} values={values} className="w-64" />
          {blanks.length > 0 && (
            <span className="text-xs text-warning" role="status" data-testid="compose-blanks">
              Still to fill in: {blanks.join(', ')}
            </span>
          )}
        </div>
      </Field>
      {mode === 'email' && attached}
      <Field label="Follow up on" optional hint="A reminder to chase, shown in the conversation and on the follow-ups list." error={errors.followUpOn ?? null}>
        <DateInput value={followUpOn} onChange={setFollowUpOn} min={today} />
        <div className="flex flex-wrap gap-1" data-print="hide">
          {quickFollowUps.map((q) => (
            <GlassButton key={q.label} size="sm" variant="ghost" onClick={() => setFollowUpOn(q.on)} aria-pressed={q.pressed}>
              {q.label}
            </GlassButton>
          ))}
        </div>
      </Field>
    </CommsFormDialog>
  )
}
