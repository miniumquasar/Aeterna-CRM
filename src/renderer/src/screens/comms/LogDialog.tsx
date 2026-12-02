/**
 * Logging a call, a meeting, a note, or a message received — or changing
 * one — with what was said, when, how long, who with, and a follow-up date.
 * A message sent from the app opens here too, but only its follow-up can
 * change. Owned by the comms domain.
 */
import { useState } from 'react'
import type { CommChannel, CommDirection, Communication, LogInput } from '@shared/contracts/comms'
import { COMM_CHANNELS, COMM_CHANNEL_LABELS, COMMS_LIMITS } from '@shared/domain/comms'
import { addDays, type CivilDate } from '@shared/domain/dates'
import { Checkbox, DateInput, Field, GlassButton, Segmented, Select, TextArea, TextInput, toast } from '@renderer/components/ui'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, CommsFormDialog, Pair, kindWords, useToday } from './kit'

export interface LogDialogProps {
  clientId: number
  /** The item to change, or null for a new one. */
  item: Communication | null
  /** What a new item starts as. */
  channel?: CommChannel
  onClose: () => void
}

const CHANNEL_OPTIONS = COMM_CHANNELS.map((c) => ({ value: c, label: c === 'email' ? 'Email (received or sent elsewhere)' : c === 'whatsapp' ? 'WhatsApp message (received or sent elsewhere)' : COMM_CHANNEL_LABELS[c] }))

const pad = (n: number): string => String(n).padStart(2, '0')

/** An instant as a local date and time for the boxes. */
function split(iso: string): { date: CivilDate; time: string } {
  const d = new Date(iso)
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

/** The boxes' local date and time as an instant (null when the date is missing). */
function joinLocal(date: CivilDate | null, time: string): string | null {
  if (!date) return null
  const t = /^\d{2}:\d{2}$/.test(time) ? time : '12:00'
  const at = new Date(`${date}T${t}:00`)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}

export function LogDialog({ clientId, item, channel: startChannel = 'call', onClose }: LogDialogProps): JSX.Element {
  const today = useToday()
  const timeline = useApiQuery('comms.timeline', { clientId }, { staleTime: 30_000 })
  const now = useState(() => split(new Date().toISOString()))[0]
  const [channel, setChannel] = useState<CommChannel>(item?.channel ?? startChannel)
  const [direction, setDirection] = useState<CommDirection>(item?.direction ?? (startChannel === 'call' ? 'outgoing' : 'incoming'))
  const [date, setDate] = useState<CivilDate | null>(item ? split(item.happenedAt).date : now.date)
  const [time, setTime] = useState(item ? split(item.happenedAt).time : now.time)
  const [duration, setDuration] = useState(item?.durationMinutes ? String(item.durationMinutes) : '')
  const [withWhom, setWithWhom] = useState(item?.withWhom ?? '')
  const [subject, setSubject] = useState(item?.subject ?? '')
  const [body, setBody] = useState(item?.body ?? '')
  const [followUpOn, setFollowUpOn] = useState<CivilDate | null>(item?.followUpOn ?? null)
  const [followUpDone, setFollowUpDone] = useState(item?.followUpState === 'done')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const log = useApiMutation('comms.log', { invalidates: COMMS_QUERIES })
  const update = useApiMutation('comms.update', { invalidates: COMMS_QUERIES })
  const complete = useApiMutation('comms.completeFollowUp', { invalidates: COMMS_QUERIES })

  const onlyFollowUp = !!item && !item.can.change
  const hasDirection = channel === 'call' || channel === 'email' || channel === 'whatsapp'
  const hasDuration = channel === 'call' || channel === 'meeting'
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field && ['body', 'subject', 'happenedAt', 'durationMinutes', 'withWhom', 'followUpOn'].includes(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }
  const bodyLabel = channel === 'note' ? 'The note' : channel === 'meeting' ? 'What was discussed or agreed' : channel === 'call' ? 'What was said or agreed' : 'The message'

  const submit = (): void => {
    setProblem(null)
    if (!onlyFollowUp && !body.trim()) {
      setErrors({ body: channel === 'note' ? 'Write the note.' : 'Write what was said or agreed.' })
      return
    }
    const happenedAt = joinLocal(date, time)
    if (!onlyFollowUp && !happenedAt) {
      setErrors({ happenedAt: 'Say when it happened.' })
      return
    }
    const minutes = duration.trim() === '' ? null : Number(duration)
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > COMMS_LIMITS.durationMinutes)) {
      setErrors({ durationMinutes: 'Enter how long it took, in minutes.' })
      return
    }
    const finish = (saved: Communication): void => {
      const after = (): void => {
        toast.success(item ? 'Saved' : 'Logged', { description: `${kindWords(saved)} · ${saved.client.name}${saved.followUpOn && saved.followUpState !== 'done' ? ' · follow-up set' : ''}` })
        onClose()
      }
      if (item && followUpOn && followUpDone !== (item.followUpState === 'done') && saved.followUpOn) {
        complete.mutate({ id: saved.id, done: followUpDone }, { onSuccess: after, onError: fail })
      } else after()
    }
    if (item) {
      const values = onlyFollowUp
        ? { followUpOn }
        : { subject: channel === 'email' ? subject.trim() || null : null, body: body.trim(), direction: hasDirection ? direction : null, happenedAt, durationMinutes: hasDuration ? minutes : null, withWhom: withWhom.trim() || null, followUpOn }
      update.mutate({ id: item.id, values }, { onSuccess: finish, onError: fail })
      return
    }
    const values: LogInput = {
      clientId,
      channel,
      direction: hasDirection ? direction : null,
      subject: channel === 'email' ? subject.trim() || null : null,
      body: body.trim(),
      happenedAt,
      durationMinutes: hasDuration ? minutes : null,
      withWhom: withWhom.trim() || null,
      followUpOn
    }
    log.mutate(values, { onSuccess: finish, onError: fail })
  }

  const quick = (label: string, d: CivilDate | null): JSX.Element => (
    <GlassButton key={label} size="sm" variant="ghost" onClick={() => setFollowUpOn(d)} aria-pressed={followUpOn === d}>
      {label}
    </GlassButton>
  )
  const people = timeline.data?.client.contacts ?? []
  const listId = `with-whom-${clientId}`

  return (
    <CommsFormDialog
      open
      onClose={onClose}
      title={item ? (onlyFollowUp ? 'Follow-up' : kindWords(item)) : startChannel === 'note' ? 'Add a note' : startChannel === 'meeting' ? 'Log a meeting' : startChannel === 'call' ? 'Log a call' : 'Log a message'}
      description={timeline.data ? `${timeline.data.client.name} (${timeline.data.client.code})` : undefined}
      size="md"
      saveLabel={item ? 'Save' : 'Log it'}
      saving={log.isPending || update.isPending || complete.isPending}
      onSave={submit}
      problem={problem}
      what={item ? 'change the conversation' : 'log calls and notes'}
      testId="log-save"
    >
      {onlyFollowUp && <p className="text-sm text-fg-muted">A message sent from the app is a record of what went out, so only its follow-up can be changed here.</p>}
      {!onlyFollowUp && (
        <Pair>
          <Field label="What happened">
            <Select
              value={channel}
              options={CHANNEL_OPTIONS}
              disabled={!!item}
              onChange={(c) => {
                setChannel(c)
                if (c === 'call') setDirection('outgoing')
                else if (c === 'email' || c === 'whatsapp') setDirection('incoming')
              }}
            />
          </Field>
          {hasDirection && (
            <Field label="Which way">
              <Segmented
                size="sm"
                fullWidth
                label="Which way"
                value={direction}
                onChange={setDirection}
                options={[
                  { value: 'outgoing', label: channel === 'call' ? 'We called them' : 'We sent it' },
                  { value: 'incoming', label: channel === 'call' ? 'They called us' : 'They sent it' }
                ]}
              />
            </Field>
          )}
        </Pair>
      )}
      {!onlyFollowUp && (
        <Pair>
          <Field label="When" required error={errors.happenedAt ?? null}>
            <div className="flex gap-2">
              <DateInput
                className="flex-1"
                value={date}
                max={today}
                onChange={(v) => {
                  setDate(v)
                  clear('happenedAt')
                }}
              />
              <TextInput type="time" className="w-28" aria-label="Time" value={time} onChange={(e) => setTime(e.target.value)} />
            </div>
          </Field>
          {hasDuration ? (
            <Field label="How long" optional error={errors.durationMinutes ?? null}>
              <TextInput
                inputMode="numeric"
                className="tabular"
                value={duration}
                placeholder="Minutes"
                trailing={<span className="text-xs">min</span>}
                onChange={(e) => {
                  setDuration(e.target.value.replace(/[^\d]/g, ''))
                  clear('durationMinutes')
                }}
              />
            </Field>
          ) : (
            <Field label="Who it was with" optional error={errors.withWhom ?? null}>
              <TextInput list={listId} value={withWhom} maxLength={COMMS_LIMITS.withWhom} onChange={(e) => setWithWhom(e.target.value)} autoComplete="off" />
            </Field>
          )}
        </Pair>
      )}
      {!onlyFollowUp && hasDuration && (
        <Field label="Who it was with" optional error={errors.withWhom ?? null}>
          <TextInput list={listId} value={withWhom} maxLength={COMMS_LIMITS.withWhom} onChange={(e) => setWithWhom(e.target.value)} autoComplete="off" />
        </Field>
      )}
      {people.length > 0 && (
        <datalist id={listId}>
          {people.map((c) => (
            <option key={c.id} value={c.name} />
          ))}
        </datalist>
      )}
      {!onlyFollowUp && channel === 'email' && (
        <Field label="Subject" optional error={errors.subject ?? null}>
          <TextInput value={subject} maxLength={COMMS_LIMITS.subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
      )}
      {!onlyFollowUp && (
        <Field label={bodyLabel} required error={errors.body ?? null}>
          <TextArea
            value={body}
            rows={5}
            autoFocus
            maxLength={COMMS_LIMITS.body}
            onChange={(e) => {
              setBody(e.target.value)
              clear('body')
            }}
            data-testid="log-body"
          />
        </Field>
      )}
      <Field label="Follow up on" optional hint="Leave it blank if there’s nothing to follow up." error={errors.followUpOn ?? null}>
        <DateInput
          value={followUpOn}
          onChange={(v) => {
            setFollowUpOn(v)
            clear('followUpOn')
          }}
          data-testid="log-follow-up"
        />
        <div className="flex flex-wrap gap-1" data-print="hide">
          {quick('Tomorrow', addDays(today, 1))}
          {quick('In a week', addDays(today, 7))}
          {quick('In a month', addDays(today, 30))}
          {followUpOn && quick('No follow-up', null)}
        </div>
      </Field>
      {item && followUpOn && <Checkbox checked={followUpDone} onChange={setFollowUpDone} label="The follow-up is done" />}
    </CommsFormDialog>
  )
}
