/**
 * The insights screens' plain logic: grouping the notifications list, the
 * bell's words, the calendar's weeks and ranges, and Home's greeting and
 * day line. No React.
 */
import { describe, expect, it } from 'vitest'
import type { AppNotification, HomeSummary } from '@shared/contracts/insights'
import { countWords, dayLabel as notificationDay, groupNotifications } from '@renderer/components/notifications/kit'
import { byDay, dayLabel, monthWeeks, rangeFor, shiftMonth, startOfWeek, weekDays } from '@renderer/screens/calendar/kit'
import { stateFromParams } from '@renderer/screens/calendar/calendarState'
import { dayWords, greetingFor, longDate } from '@renderer/screens/home/HomeScreen'

const NOW = new Date('2026-10-27T15:00:00Z')

const note = (id: number, severity: AppNotification['severity'], createdAt: string, doneAt: string | null = null): AppNotification => ({
  id,
  kind: 'deadlines.due',
  group: 'deadlines',
  severity,
  title: `N${id}`,
  body: null,
  client: null,
  route: null,
  routeParams: null,
  audience: null,
  createdAt,
  readAt: null,
  doneAt,
  doneReason: doneAt ? 'dismissed' : null
})

describe('the notifications list', () => {
  it('puts the urgent ones first, then the rest by day, each heading once', () => {
    const items = [note(6, 'danger', '2026-10-27T09:00:00Z'), note(2, 'danger', '2026-10-26T09:00:00Z'), note(5, 'info', '2026-10-27T08:00:00Z'), note(4, 'warning', '2026-10-26T10:00:00Z'), note(1, 'info', '2026-10-10T10:00:00Z')]
    expect(groupNotifications(items, 'open', NOW).map((g) => [g.label, g.items.map((n) => n.id)])).toEqual([
      ['Urgent', [6, 2]],
      ['Today', [5]],
      ['Yesterday', [4]],
      ['10 Oct 2026', [1]]
    ])
  })

  it('groups done ones by the day they were done, urgent or not', () => {
    const items = [note(3, 'danger', '2026-10-01T09:00:00Z', '2026-10-27T09:00:00Z'), note(2, 'info', '2026-10-26T09:00:00Z', '2026-10-27T08:00:00Z'), note(1, 'info', '2026-10-25T09:00:00Z', '2026-10-26T08:00:00Z')]
    expect(groupNotifications(items, 'done', NOW).map((g) => [g.label, g.items.map((n) => n.id)])).toEqual([
      ['Today', [3, 2]],
      ['Yesterday', [1]]
    ])
    expect(notificationDay('2026-10-27T00:30:00Z', NOW)).toBe('Today')
    expect(notificationDay('2026-10-26T23:30:00Z', NOW)).toBe('Yesterday')
    expect(notificationDay('2026-06-30T23:30:00Z', NOW)).toBe('1 Jul 2026')
  })

  it('says how many need attention', () => {
    expect(countWords(null)).toBe('Nothing needs your attention')
    expect(countWords({ open: 0, unread: 0, urgent: 0 })).toBe('Nothing needs your attention')
    expect(countWords({ open: 1, unread: 1, urgent: 0 })).toBe('1 needs attention')
    expect(countWords({ open: 4, unread: 2, urgent: 1 })).toBe('4 need attention, 1 urgent')
  })
})

describe('the calendar', () => {
  it('lays a month out Monday first, with nulls outside it', () => {
    const weeks = monthWeeks('2026-10')
    expect(weeks).toHaveLength(5)
    expect(weeks[0]).toEqual([null, null, null, '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'])
    expect(weeks[4]).toEqual(['2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', null])
    expect(monthWeeks('2026-02')[0][0]).toBe(null)
    expect(monthWeeks('2027-02')).toHaveLength(4)
  })

  it('finds the week of a day and shifts months', () => {
    expect(startOfWeek('2026-10-27')).toBe('2026-10-26')
    expect(startOfWeek('2026-10-26')).toBe('2026-10-26')
    expect(startOfWeek('2026-11-01')).toBe('2026-10-26')
    expect(weekDays('2026-10-27')[6]).toBe('2026-11-01')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(rangeFor('month', '2026-10-27')).toEqual({ from: '2026-09-28', to: '2026-11-01' })
    expect(rangeFor('week', '2026-10-27')).toEqual({ from: '2026-10-26', to: '2026-11-01' })
  })

  it('names a day by what it holds, and reads a link', () => {
    const map = byDay({
      deadlines: [{ id: 1, dueDate: '2026-10-27', daysLeft: 0 } as never, { id: 2, dueDate: '2026-10-20', daysLeft: -7 } as never],
      tasks: [{ id: 3, dueDate: '2026-10-27', daysLeft: 0 } as never, { id: 4, dueDate: null, daysLeft: null } as never]
    })
    expect(dayLabel('2026-10-27', map.get('2026-10-27'))).toBe('Tuesday 27 October 2026: 1 deadline and 1 task')
    expect(dayLabel('2026-10-20', map.get('2026-10-20'))).toBe('Tuesday 20 October 2026: 1 deadline, 1 overdue')
    expect(dayLabel('2026-10-21', map.get('2026-10-21'))).toBe('Wednesday 21 October 2026')
    expect(stateFromParams({}, '2026-10-27')).toBeNull()
    expect(stateFromParams({ month: '2026-12' }, '2026-10-27')).toEqual({ focused: '2026-12-01', chosen: null })
    expect(stateFromParams({ month: '2026-10' }, '2026-10-27')).toEqual({ focused: '2026-10-01', chosen: '2026-10-27' })
    expect(stateFromParams({ day: '2026-11-05', view: 'week' }, '2026-10-27')).toEqual({ focused: '2026-11-05', chosen: '2026-11-05', view: 'week' })
    expect(stateFromParams({ day: 'soon' }, '2026-10-27')).toBeNull()
  })
})

describe('Home’s words', () => {
  it('greets by the hour in the UK and writes the date in full', () => {
    expect(greetingFor(new Date('2026-10-27T08:00:00Z'))).toBe('Good morning')
    expect(greetingFor(new Date('2026-10-27T13:00:00Z'))).toBe('Good afternoon')
    expect(greetingFor(new Date('2026-07-27T17:30:00Z'))).toBe('Good evening')
    expect(longDate('2026-10-27')).toBe('Tuesday 27 October 2026')
  })

  it('says what the day holds', () => {
    const base = {
      firstDay: false,
      deadlines: { overdue: 0, dueToday: 0, dueThisWeek: 0, dueIn30Days: 0, mine: { overdue: 0, dueThisWeek: 0, dueIn30Days: 0 }, next: null, today: '2026-10-27' },
      tasks: { open: 0, overdue: 0, dueToday: 0, dueThisWeek: 0, mine: { open: 0, overdue: 0, dueToday: 0, dueThisWeek: 0 }, today: '2026-10-27' },
      followUps: { open: 0, dueToday: 0, overdue: 0, mine: { open: 0, dueToday: 0, overdue: 0 } }
    } as unknown as HomeSummary
    expect(dayWords(base)).toBe('Nothing is overdue and nothing falls due today. A quiet day for catching up.')
    expect(dayWords({ ...base, firstDay: true })).toBe('Let’s set the practice up.')
    expect(dayWords({ ...base, deadlines: { ...base.deadlines, overdue: 2, dueToday: 1, dueThisWeek: 3 }, tasks: { ...base.tasks, overdue: 1 }, followUps: { ...base.followUps, dueToday: 1 } })).toBe('3 overdue, 1 due today, 2 more due this week, 1 follow-up waiting.')
  })
})
