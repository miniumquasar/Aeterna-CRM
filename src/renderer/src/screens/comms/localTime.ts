/**
 * An instant as the date and the time boxes of a form show it, and back: in
 * this PC's own time, as the person reads the clock. Used where something
 * that happened is logged: on a client's conversation (useLogDialog.ts) and
 * on an enquiry's timeline (screens/enquiries). Owned by the comms domain.
 */
import type { CivilDate } from '@shared/domain/dates'

const pad = (n: number): string => String(n).padStart(2, '0')

/** An instant as a local date and time for the boxes. */
export function localParts(iso: string): { date: CivilDate; time: string } {
  const d = new Date(iso)
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` }
}

/** The boxes' local date and time as an instant (null when the date is missing); midday where the time isn't one. */
export function localInstant(date: CivilDate | null, time: string): string | null {
  if (!date) return null
  const t = /^\d{2}:\d{2}$/.test(time) ? time : '12:00'
  const at = new Date(`${date}T${t}:00`)
  return Number.isNaN(at.getTime()) ? null : at.toISOString()
}
