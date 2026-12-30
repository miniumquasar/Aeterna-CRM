/**
 * Logging a note, a call or a meeting on an enquiry's timeline, or changing
 * one, drawn: which way a call went, when, how long a call or a meeting took,
 * and what was said. Visual only (CLAUDE.md, State Separation; 03_UI_Spec
 * §7.1): everything it shows and does comes from useEntryDialog(). Owned by
 * the intake domain.
 */
import { ENQUIRY_LIMITS, type LoggedEntryKind } from '@shared/domain/intake'
import { DateInput, Field, Segmented, TextArea, TextInput } from '@renderer/components/ui'
import { FormDialog, Pair } from '@renderer/screens/clients/kit/ui'
import type { EntryDialogState } from './useEntryDialog'

const TITLES: Record<LoggedEntryKind, { add: string; change: string; body: string }> = {
  note: { add: 'Add a note', change: 'Change the note', body: 'The note' },
  call: { add: 'Log a call', change: 'Change the call', body: 'What was said or agreed' },
  meeting: { add: 'Log a meeting', change: 'Change the meeting', body: 'What was discussed or agreed' }
}
const DIRECTIONS = [
  { value: 'incoming', label: 'They called us' },
  { value: 'outgoing', label: 'We called them' }
] as const

export function EntryDialogView({ kind, changing, direction, setDirection, date, setDate, time, setTime, today, hasDuration, duration, setDuration, body, setBody, error, problem, saving, save, onClose }: EntryDialogState): JSX.Element {
  const words = TITLES[kind]
  return (
    <FormDialog open onClose={onClose} title={changing ? words.change : words.add} what="change enquiries" saveLabel={changing ? 'Save' : 'Log it'} saving={saving} onSave={save} problem={problem}>
      {kind === 'call' && (
        <Field label="Which way">
          <Segmented size="sm" label="Which way" value={direction} onChange={setDirection} options={DIRECTIONS} />
        </Field>
      )}
      <Pair>
        <Field label="When" error={error('happenedAt')}>
          <div className="flex gap-2">
            <DateInput className="flex-1" value={date} max={today} onChange={setDate} />
            <TextInput type="time" className="w-28" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
        </Field>
        {hasDuration && (
          <Field label="How long" optional error={error('durationMinutes')}>
            <TextInput inputMode="numeric" className="tabular" value={duration} placeholder="Minutes" trailing={<span className="text-xs">min</span>} onChange={(e) => setDuration(e.target.value)} />
          </Field>
        )}
      </Pair>
      <Field label={words.body} error={error('body')}>
        <TextArea value={body} rows={5} maxLength={ENQUIRY_LIMITS.entryBody} onChange={(e) => setBody(e.target.value)} data-autofocus data-testid="entry-body" />
      </Field>
    </FormDialog>
  )
}
