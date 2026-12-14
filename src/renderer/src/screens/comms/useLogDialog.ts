/**
 * Logging a call, a meeting, a note, or a message received — or changing
 * one: state and actions for LogDialogView.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict). Owned by the comms domain.
 *
 * useLogDialog() reads the client's conversation (`comms.timeline`, for the
 * client's name and code and the contacts offered for Who it was with) and
 * holds the form: what happened and which way, when, how long, who with, the
 * subject for an email, the text, and a follow-up date with its quick
 * choices; the dialog's own checks and the fields a refusal sends the person
 * to. A message sent from the app opens here too, but only its follow-up can
 * change. Save runs `comms.log` for a new item or `comms.update` for a
 * change, then `comms.completeFollowUp` when The follow-up is done was ticked
 * or unticked, each invalidating through COMMS_QUERIES, with the same toasts.
 *
 *   <LogDialogView {...useLogDialog({ clientId, item, channel, onClose })} />
 */
import { useState } from 'react'
import type { Communication, LogInput, TimelineContact } from '@shared/contracts/comms'
import { COMM_CHANNELS, COMM_CHANNEL_LABELS, COMMS_LIMITS, channelHasDirection, channelHasDuration, usualDirection, type CommChannel, type CommDirection } from '@shared/domain/comms'
import { addDays, type CivilDate } from '@shared/domain/dates'
import type { SegmentedOption, SelectOption } from '@renderer/components/ui'
import { toast } from '@renderer/stores/toast'
import { useApiMutation, useApiQuery } from '@renderer/lib/api'
import { refusedField } from '@renderer/screens/clients/kit/ui'
import { COMMS_QUERIES, kindWords, useToday } from './kit'
import type { QuickFollowUp } from './useComposeDialog'

export interface LogDialogProps {
  clientId: number
  /** The item to change, or null for a new one. */
  item: Communication | null
  /** What a new item starts as. */
  channel?: CommChannel
  onClose: () => void
}

const CHANNEL_OPTIONS: ReadonlyArray<SelectOption<CommChannel>> = COMM_CHANNELS.map((c) => ({ value: c, label: c === 'email' ? 'Email (received or sent elsewhere)' : c === 'whatsapp' ? 'WhatsApp message (received or sent elsewhere)' : COMM_CHANNEL_LABELS[c] }))

/** The fields a refusal may name, each shown under its box. */
const REFUSED_FIELDS = ['body', 'subject', 'happenedAt', 'durationMinutes', 'withWhom', 'followUpOn']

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

/** The dialog's title for a new item, by what it starts as. */
function newTitle(channel: CommChannel): string {
  return channel === 'note' ? 'Add a note' : channel === 'meeting' ? 'Log a meeting' : channel === 'call' ? 'Log a call' : 'Log a message'
}

/** The label over the text, by what happened. */
function bodyLabelFor(channel: CommChannel): string {
  return channel === 'note' ? 'The note' : channel === 'meeting' ? 'What was discussed or agreed' : channel === 'call' ? 'What was said or agreed' : 'The message'
}

export interface LogDialogState {
  onClose: () => void
  title: string
  /** The client, by name and code, once the conversation is read. */
  description: string | undefined
  saveLabel: string
  saving: boolean
  save: () => void
  /** A refusal that names no field. */
  problem: string | null
  /** What saving does, for the read-only note. */
  what: string
  /** The dialog's checks and the refusals that name a field, by field (body, subject, happenedAt, durationMinutes, withWhom, followUpOn). */
  errors: Readonly<Record<string, string>>
  /** A message sent from the app: only its follow-up can change. */
  onlyFollowUp: boolean
  channel: CommChannel
  channelOptions: ReadonlyArray<SelectOption<CommChannel>>
  /** What happened can't change once an item exists. */
  channelLocked: boolean
  /** Change what happened, setting which way it usually went. */
  changeChannel: (channel: CommChannel) => void
  /** Calls and messages go one way or the other; notes and meetings don't. */
  hasDirection: boolean
  direction: CommDirection
  setDirection: (direction: CommDirection) => void
  /** Which way, in the words for a call or a message. */
  directionOptions: ReadonlyArray<SegmentedOption<CommDirection>>
  date: CivilDate | null
  changeDate: (date: CivilDate | null) => void
  time: string
  setTime: (time: string) => void
  /** The latest date it can have happened on, and where the quick follow-ups count from. */
  today: CivilDate
  /** Calls and meetings take how long they lasted. */
  hasDuration: boolean
  duration: string
  /** Change how long it took, keeping only digits. */
  changeDuration: (text: string) => void
  withWhom: string
  setWithWhom: (text: string) => void
  /** The id of the list of the client's contacts offered for Who it was with. */
  peopleListId: string
  people: readonly TimelineContact[]
  /** The subject, for an email. */
  showSubject: boolean
  subject: string
  setSubject: (text: string) => void
  bodyLabel: string
  body: string
  changeBody: (text: string) => void
  followUpOn: CivilDate | null
  /** Change the follow-up date in its box, clearing its check. */
  changeFollowUpOn: (on: CivilDate | null) => void
  /** Choose a quick follow-up. */
  setFollowUpOn: (on: CivilDate | null) => void
  /** Tomorrow, In a week, In a month, and No follow-up while one is set. */
  quickFollowUps: QuickFollowUp[]
  /** An item being changed that has a follow-up date. */
  showFollowUpDone: boolean
  followUpDone: boolean
  setFollowUpDone: (done: boolean) => void
}

export function useLogDialog({ clientId, item, channel: startChannel = 'call', onClose }: LogDialogProps): LogDialogState {
  const today = useToday()
  const timeline = useApiQuery('comms.timeline', { clientId }, { staleTime: 30_000 })
  const now = useState(() => split(new Date().toISOString()))[0]
  const [channel, setChannel] = useState<CommChannel>(item?.channel ?? startChannel)
  const [direction, setDirection] = useState<CommDirection>(item?.direction ?? usualDirection(startChannel))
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
  const hasDirection = channelHasDirection(channel)
  const hasDuration = channelHasDuration(channel)
  const clear = (field: string): void => setErrors((e) => (field in e ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== field)) : e))
  const fail = (err: unknown): void => {
    const f = refusedField(err)
    if (f.field && REFUSED_FIELDS.includes(f.field)) setErrors({ [f.field]: f.message })
    else setProblem(f.message)
  }

  const save = (): void => {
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

  const quick = (label: string, on: CivilDate | null): QuickFollowUp => ({ label, on, pressed: followUpOn === on })

  return {
    onClose,
    title: item ? (onlyFollowUp ? 'Follow-up' : kindWords(item)) : newTitle(startChannel),
    description: timeline.data ? `${timeline.data.client.name} (${timeline.data.client.code})` : undefined,
    saveLabel: item ? 'Save' : 'Log it',
    saving: log.isPending || update.isPending || complete.isPending,
    save,
    problem,
    what: item ? 'change the conversation' : 'log calls and notes',
    errors,
    onlyFollowUp,
    channel,
    channelOptions: CHANNEL_OPTIONS,
    channelLocked: !!item,
    changeChannel: (c) => {
      setChannel(c)
      if (channelHasDirection(c)) setDirection(usualDirection(c))
    },
    hasDirection,
    direction,
    setDirection,
    directionOptions: [
      { value: 'outgoing', label: channel === 'call' ? 'We called them' : 'We sent it' },
      { value: 'incoming', label: channel === 'call' ? 'They called us' : 'They sent it' }
    ],
    date,
    changeDate: (v) => {
      setDate(v)
      clear('happenedAt')
    },
    time,
    setTime,
    today,
    hasDuration,
    duration,
    changeDuration: (text) => {
      setDuration(text.replace(/[^\d]/g, ''))
      clear('durationMinutes')
    },
    withWhom,
    setWithWhom,
    peopleListId: `with-whom-${clientId}`,
    people: timeline.data?.client.contacts ?? [],
    showSubject: !onlyFollowUp && channel === 'email',
    subject,
    setSubject,
    bodyLabel: bodyLabelFor(channel),
    body,
    changeBody: (text) => {
      setBody(text)
      clear('body')
    },
    followUpOn,
    changeFollowUpOn: (on) => {
      setFollowUpOn(on)
      clear('followUpOn')
    },
    setFollowUpOn,
    quickFollowUps: [quick('Tomorrow', addDays(today, 1)), quick('In a week', addDays(today, 7)), quick('In a month', addDays(today, 30)), ...(followUpOn ? [quick('No follow-up', null)] : [])],
    showFollowUpDone: !!item && !!followUpOn,
    followUpDone,
    setFollowUpDone
  }
}
