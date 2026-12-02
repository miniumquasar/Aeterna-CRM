/**
 * Logging a call, a meeting, a note, or a message received — or changing
 * one — drawn: what happened and which way, when, how long, who with, the
 * subject for an email, what was said, and a follow-up date with its quick
 * choices. A message sent from the app shows only its follow-up. Visual only
 * (CLAUDE.md, State Separation; 03_UI_Spec §7.1): everything it shows and
 * does comes from useLogDialog(). Owned by the comms domain.
 */
import { COMMS_LIMITS } from '@shared/domain/comms'
import { Checkbox, DateInput, Field, GlassButton, Segmented, Select, TextArea, TextInput } from '@renderer/components/ui'
import { CommsFormDialog, Pair } from './kit'
import type { LogDialogState } from './useLogDialog'

export function LogDialogView({
  onClose,
  title,
  description,
  saveLabel,
  saving,
  save,
  problem,
  what,
  errors,
  onlyFollowUp,
  channel,
  channelOptions,
  channelLocked,
  changeChannel,
  hasDirection,
  direction,
  setDirection,
  directionOptions,
  date,
  changeDate,
  time,
  setTime,
  today,
  hasDuration,
  duration,
  changeDuration,
  withWhom,
  setWithWhom,
  peopleListId,
  people,
  showSubject,
  subject,
  setSubject,
  bodyLabel,
  body,
  changeBody,
  followUpOn,
  changeFollowUpOn,
  setFollowUpOn,
  quickFollowUps,
  showFollowUpDone,
  followUpDone,
  setFollowUpDone
}: LogDialogState): JSX.Element {
  const withWhomField = (
    <Field label="Who it was with" optional error={errors.withWhom ?? null}>
      <TextInput list={peopleListId} value={withWhom} maxLength={COMMS_LIMITS.withWhom} onChange={(e) => setWithWhom(e.target.value)} autoComplete="off" />
    </Field>
  )

  return (
    <CommsFormDialog open onClose={onClose} title={title} description={description} size="md" saveLabel={saveLabel} saving={saving} onSave={save} problem={problem} what={what} testId="log-save">
      {onlyFollowUp && <p className="text-sm text-fg-muted">A message sent from the app is a record of what went out, so only its follow-up can be changed here.</p>}
      {!onlyFollowUp && (
        <Pair>
          <Field label="What happened">
            <Select value={channel} options={channelOptions} disabled={channelLocked} onChange={changeChannel} />
          </Field>
          {hasDirection && (
            <Field label="Which way">
              <Segmented size="sm" fullWidth label="Which way" value={direction} onChange={setDirection} options={directionOptions} />
            </Field>
          )}
        </Pair>
      )}
      {!onlyFollowUp && (
        <Pair>
          <Field label="When" required error={errors.happenedAt ?? null}>
            <div className="flex gap-2">
              <DateInput className="flex-1" value={date} max={today} onChange={changeDate} />
              <TextInput type="time" className="w-28" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </Field>
          {hasDuration ? (
            <Field label="How long" optional error={errors.durationMinutes ?? null}>
              <TextInput inputMode="numeric" className="tabular" value={duration} placeholder="Minutes" trailing={<span className="text-xs">min</span>} onChange={(e) => changeDuration(e.target.value)} />
            </Field>
          ) : (
            withWhomField
          )}
        </Pair>
      )}
      {!onlyFollowUp && hasDuration && withWhomField}
      {people.length > 0 && (
        <datalist id={peopleListId}>
          {people.map((c) => (
            <option key={c.id} value={c.name} />
          ))}
        </datalist>
      )}
      {showSubject && (
        <Field label="Subject" optional error={errors.subject ?? null}>
          <TextInput value={subject} maxLength={COMMS_LIMITS.subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
      )}
      {!onlyFollowUp && (
        <Field label={bodyLabel} required error={errors.body ?? null}>
          <TextArea value={body} rows={5} autoFocus maxLength={COMMS_LIMITS.body} onChange={(e) => changeBody(e.target.value)} data-testid="log-body" />
        </Field>
      )}
      <Field label="Follow up on" optional hint="Leave it blank if there’s nothing to follow up." error={errors.followUpOn ?? null}>
        <DateInput value={followUpOn} onChange={changeFollowUpOn} data-testid="log-follow-up" />
        <div className="flex flex-wrap gap-1" data-print="hide">
          {quickFollowUps.map((q) => (
            <GlassButton key={q.label} size="sm" variant="ghost" onClick={() => setFollowUpOn(q.on)} aria-pressed={q.pressed}>
              {q.label}
            </GlassButton>
          ))}
        </div>
      </Field>
      {showFollowUpDone && <Checkbox checked={followUpDone} onChange={setFollowUpDone} label="The follow-up is done" />}
    </CommsFormDialog>
  )
}
