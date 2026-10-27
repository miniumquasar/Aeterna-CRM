/**
 * The calendar's state, kept while the person moves around the app: the
 * view, the day with focus and the day chosen. A link's { month, day,
 * view } is written here once, then the address stays plain.
 */
import { create } from 'zustand'
import { isCivilDate, todayInLondon, type CivilDate } from '@shared/domain/dates'
import { isMonthKey, monthOf, type View } from './kit'

export interface CalendarState {
  view: View
  focused: CivilDate
  chosen: CivilDate | null
  set(patch: Partial<Pick<CalendarState, 'view' | 'focused' | 'chosen'>>): void
}

export const useCalendarState = create<CalendarState>((set) => ({
  view: 'month',
  focused: todayInLondon(),
  chosen: todayInLondon(),
  set: (patch) => set(patch)
}))

/** What a link asks for, or null when it asks nothing. */
export function stateFromParams(p: Record<string, string | number>, today: CivilDate = todayInLondon()): Partial<Pick<CalendarState, 'view' | 'focused' | 'chosen'>> | null {
  const out: Partial<Pick<CalendarState, 'view' | 'focused' | 'chosen'>> = {}
  if (isCivilDate(p.day)) {
    out.focused = p.day
    out.chosen = p.day
  } else if (isMonthKey(p.month)) {
    out.focused = `${p.month}-01`
    out.chosen = p.month === monthOf(today) ? today : null
  }
  if (p.view === 'week' || p.view === 'month') out.view = p.view
  return Object.keys(out).length ? out : null
}
