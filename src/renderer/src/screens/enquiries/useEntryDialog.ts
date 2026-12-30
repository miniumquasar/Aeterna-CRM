/**
 * Logging a note, a call or a meeting on an enquiry's timeline, or changing
 * one: state and actions for EntryDialogView.tsx, which draws what this
 * returns (03_UI_Spec §7.1, OD-2 strict). Owned by the intake domain.
 *
 * The channel:
 *  - `enquiries.logEntry`: what happened and when, which way a call went, how
 *    long a call or a meeting took, and what was said.
 *
 *   <EntryDialogView {...useEntryDialog({ enquiryId, kind: 'call', entry: null, onClose })} />
 */
import { useState } from 'react'
import type { EnquiryEntry } from '@shared/contracts/intake'
import { channelHasDuration, type CommDirection } from '@shared/domain/comms'
import { todayInLondon, type CivilDate } from '@shared/domain/dates'
import { ENQUIRY_LIMITS, type LoggedEntryKind } from '@shared/domain/intake'
import { useApiMutation } from '@renderer/lib/api'
import { useFormErrors } from '@renderer/screens/clients/kit/form'
import { localInstant, localParts } from '@renderer/screens/comms/localTime'
import { toast } from '@renderer/stores/toast'
import { ENQUIRY_QUERIES } from './enquiriesKit'

export interface EntryDialogProps {
  enquiryId: number
  kind: LoggedEntryKind
  /** The entry to change, or null for a new one. */
  entry: EnquiryEntry | null
  onClose: () => void
}

export interface EntryDialogState {
  kind: LoggedEntryKind
  /** Changing one, not logging one. */
  changing: boolean
  direction: CommDirection
  setDirection: (direction: CommDirection) => void
  date: CivilDate | null
  setDate: (date: CivilDate | null) => void
  time: string
  setTime: (time: string) => void
  /** The latest day it can have happened on. */
  today: CivilDate
  /** Calls and meetings say how long they took. */
  hasDuration: boolean
  duration: string
  setDuration: (text: string) => void
  body: string
  setBody: (text: string) => void
  error: (box: 'happenedAt' | 'durationMinutes' | 'body') => string | null
  problem: string | null
  saving: boolean
  save: () => void
  onClose: () => void
}

export function useEntryDialog({ enquiryId, kind, entry, onClose }: EntryDialogProps): EntryDialogState {
  const [started] = useState(() => localParts(entry?.happenedAt ?? new Date().toISOString()))
  const [direction, setDirection] = useState<CommDirection>(entry?.direction ?? 'incoming')
  const [date, setDate] = useState<CivilDate | null>(started.date)
  const [time, setTime] = useState(started.time)
  const [duration, setDuration] = useState(entry?.durationMinutes ? String(entry.durationMinutes) : '')
  const [body, setBody] = useState(entry?.body ?? '')
  const [local, setLocal] = useState<Record<string, string>>({})
  const refusals = useFormErrors()
  const log = useApiMutation('enquiries.logEntry', { invalidates: ENQUIRY_QUERIES })
  const hasDuration = channelHasDuration(kind)
  /** A box changed: what was said under it goes. */
  const clear = (box: string): void => {
    setLocal(({ [box]: _gone, ...rest }) => rest)
    refusals.clear(box)
  }

  const save = (): void => {
    // A time that wasn't touched is sent as it was: the boxes hold no seconds.
    const happenedAt = entry && date === started.date && time === started.time ? entry.happenedAt : localInstant(date, time)
    const minutes = duration === '' ? null : Number(duration)
    const wrong: Record<string, string> = {}
    if (!body.trim()) wrong.body = kind === 'note' ? 'Write the note.' : 'Write what was said or agreed.'
    if (!happenedAt) wrong.happenedAt = 'Say when it happened.'
    if (hasDuration && minutes !== null && minutes > ENQUIRY_LIMITS.durationMinutes) wrong.durationMinutes = 'Enter how long it took, in minutes.'
    setLocal(wrong)
    if (Object.keys(wrong).length > 0) return
    refusals.reset()
    log.mutate(
      { enquiryId, id: entry?.id ?? null, values: { kind, direction: kind === 'call' ? direction : null, subject: entry?.subject ?? null, body: body.trim(), happenedAt, durationMinutes: hasDuration ? minutes : null } },
      {
        onSuccess: () => {
          toast.success(entry ? 'Saved' : 'Logged')
          onClose()
        },
        onError: refusals.fail
      }
    )
  }

  return {
    kind,
    changing: entry !== null,
    direction,
    setDirection,
    date,
    setDate: (next) => {
      setDate(next)
      clear('happenedAt')
    },
    time,
    setTime: (next) => {
      setTime(next)
      clear('happenedAt')
    },
    today: todayInLondon(new Date()),
    hasDuration,
    duration,
    setDuration: (text) => {
      setDuration(text.replace(/\D/g, ''))
      clear('durationMinutes')
    },
    body,
    setBody: (text) => {
      setBody(text)
      clear('body')
    },
    error: (box) => local[box] ?? refusals.errors[box] ?? null,
    problem: refusals.problem,
    saving: log.isPending,
    save,
    onClose
  }
}
