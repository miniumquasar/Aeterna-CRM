// @vitest-environment jsdom
/**
 * The insights screens with a fake main process: Home (the figures, the
 * priorities, the first-day state, the error state), Activity →
 * Notifications (the list, Done, the empty state), the bell (the count,
 * the panel, Mark all done, a problem with Try again), the calendar (the month, moving by keyboard,
 * a day's list, the days drawn loading, a problem with Try again) and Settings → Notifications
 * (and who it says shows a desktop notification: Windows, or macOS on a Mac). Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AppNotification, CalendarRange, HomeSummary, NotificationCounts, NotificationSettings } from '@shared/contracts/insights'
import type { DeadlineRow } from '@shared/contracts/compliance'
import type { TaskRow } from '@shared/contracts/work'
import { NotificationBell } from '@renderer/components/notifications/NotificationBell'
import { useBellStore } from '@renderer/components/notifications/kit'
import ActivityScreen from '@renderer/screens/activity/ActivityScreen'
import CalendarScreen from '@renderer/screens/calendar/CalendarScreen'
import { useCalendarState } from '@renderer/screens/calendar/calendarState'
import HomeScreen from '@renderer/screens/home/HomeScreen'
import NotificationsSection from '@renderer/screens/settings/NotificationsSection'
import { useRouter } from '@renderer/stores/router'
import { PARTNER, callsTo, installBridge, ok, refuse, renderWithApp } from '../clients/kit'

const TODAY = '2026-10-27'
const CLIENT = { id: 1, code: 'CL0001', name: 'Alder Bakeries Ltd' }
const ME = { id: 1, name: 'Pat Partner' }
const SAM = { id: 3, name: 'Sam Staff' }

const counts = (over: Partial<NotificationCounts> = {}): NotificationCounts => ({ open: 0, unread: 0, urgent: 0, ...over })

function notification(over: Partial<AppNotification>): AppNotification {
  return {
    id: 1,
    kind: 'deadlines.overdue',
    group: 'deadlines',
    severity: 'danger',
    title: 'VAT return overdue: Alder Bakeries Ltd',
    body: 'Quarter ending 30 Sep 2026. It was due on 7 November 2026, 3 days ago.',
    client: CLIENT,
    route: 'clientFile',
    routeParams: { clientId: 1, tab: 'deadlines' },
    audience: null,
    createdAt: '2026-10-27T08:00:00.000Z',
    readAt: null,
    doneAt: null,
    doneReason: null,
    ...over
  }
}

function deadline(over: Partial<DeadlineRow>): DeadlineRow {
  // A period ending today or later is still under way, as main works it out.
  const periodEnd = over.periodEnd ?? '2026-03-31'
  return {
    id: 10,
    client: { ...CLIENT, type: 'company', noLonger: null },
    kind: 'accounts',
    kindLabel: 'Annual accounts',
    period: 'Year ending 31 Mar 2026',
    periodEnd: '2026-03-31',
    periodStart: '2025-04-01',
    taxYear: null,
    dueDate: '2026-10-29',
    daysLeft: 2,
    periodInProgress: periodEnd >= TODAY,
    status: 'open',
    historic: false,
    urgency: 'soon',
    basis: 'Nine months after the year end.',
    origin: 'generated',
    assignee: ME,
    doneOn: null,
    reference: null,
    notNeededReason: null,
    doneBy: null,
    doneAt: null,
    note: null,
    submission: null,
    submissionKind: null,
    can: { change: true, assign: true },
    ...over
  }
}

function task(over: Partial<TaskRow>): TaskRow {
  return {
    id: 20,
    title: 'Chase the bank statements',
    notes: null,
    client: { ...CLIENT, noLonger: null },
    deadline: null,
    assignee: ME,
    dueDate: TODAY,
    daysLeft: 0,
    group: 'today',
    priority: 'normal',
    status: 'open',
    doneAt: null,
    doneBy: null,
    createdBy: ME,
    createdAt: '2026-10-01T09:00:00.000Z',
    updatedAt: '2026-10-01T09:00:00.000Z',
    can: { change: true, delete: true },
    ...over
  }
}

function home(over: Partial<HomeSummary> = {}): HomeSummary {
  return {
    today: TODAY,
    firstDay: false,
    clients: { live: 42, noLonger: 3, mine: 12 },
    deadlines: { overdue: 2, dueToday: 1, dueThisWeek: 4, dueIn30Days: 9, mine: { overdue: 1, dueThisWeek: 2, dueIn30Days: 3 }, next: null, today: TODAY },
    tasks: { open: 7, overdue: 1, dueToday: 2, dueThisWeek: 3, mine: { open: 3, overdue: 0, dueToday: 1, dueThisWeek: 1 }, today: TODAY },
    money: { owedPence: 1250000, overduePence: 300000, overdueInvoices: 2, clientsOwing: 5, unbilledWipPence: 480000 },
    aml: { noCheck: 3, overdue: 1, dueSoon: 0 },
    engagementGaps: 4,
    issues: { open: 2, needFixing: 1 },
    followUps: { open: 1, dueToday: 1, overdue: 0, mine: { open: 1, dueToday: 1, overdue: 0 } },
    priorities: [
      { key: 'task:20', kind: 'task', id: 20, title: 'Chase the bank statements', detail: null, client: CLIENT, dueDate: TODAY, daysLeft: 0, mine: true, assignee: ME, route: 'tasks', routeParams: { task: 20 } },
      { key: 'deadline:10', kind: 'deadline', id: 10, title: 'VAT return', detail: 'Quarter ending 30 Sep 2026', client: CLIENT, dueDate: '2026-10-24', daysLeft: -3, mine: false, assignee: SAM, route: 'clientFile', routeParams: { clientId: 1, tab: 'deadlines' } }
    ],
    myTasks: [task({})],
    deadlinesByMonth: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(10 + i).padStart(2, '0')}`, label: `M${i}`, overdue: i === 0 ? 2 : 0, due: i + 1, mine: 1 })),
    recentActivity: [{ id: 1, at: '2026-10-27T09:00:00.000Z', who: 'Sam Staff', byApp: false, action: 'tasks.create', entity: 'task', summary: 'Added the task “Chase the bank statements”', kind: 'work', client: CLIENT }],
    notifications: counts({ open: 1, unread: 1, urgent: 1 }),
    licence: { state: 'trial', readOnly: false, validUntil: '2026-12-06', daysRemaining: 41, licensedTo: null, remind: false },
    backup: { available: true, lastBackupAt: '2026-10-26T23:30:00.000Z', nextDue: '2026-10-27T23:30:00.000Z', problem: null, automatic: true },
    health: { health: 'ok', message: null },
    ...over
  }
}

const settings = (over: Partial<NotificationSettings> = {}): NotificationSettings => ({
  practice: { deadlineDays: 30, summariseAbove: 5, desktop: true },
  personal: { toasts: true, desktop: true, deadlines: true, tasks: true },
  canChangePractice: true,
  ...over
})

// jsdom has no ResizeObserver; the chart's container needs one.
window.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof window.ResizeObserver

beforeEach(() => {
  useRouter.getState().reset()
  useBellStore.setState({ counts: null, panelOpen: false })
  useCalendarState.setState({ view: 'month', focused: TODAY, chosen: TODAY })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Home', () => {
  it('shows the greeting, the figures and the priorities, each opening its screen', async () => {
    installBridge({ 'home.summary': () => ok(home()), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<HomeScreen />)
    await screen.findByText('3 overdue, 3 due today, 4 more due this week, 1 follow-up waiting.')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/^Good (morning|afternoon|evening), Pat$/)
    const figures = screen.getByRole('region', { name: 'The practice’s figures' })
    expect(within(figures).getByText('Live clients')).toBeTruthy()
    expect(within(figures).getByText('3 no longer clients')).toBeTruthy()
    await userEvent.click(within(figures).getByRole('button', { name: /Overdue deadlines/ }))
    expect(useRouter.getState().location).toEqual({ id: 'deadlines', params: { due: 'overdue' } })
    const priorities = screen.getByTestId('home-priorities')
    expect(within(priorities).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Open: Chase the bank statements for Alder Bakeries Ltd, due today',
      'Open: VAT return for Alder Bakeries Ltd, 3 days overdue'
    ])
    await userEvent.click(within(priorities).getAllByRole('button')[1])
    expect(useRouter.getState().location).toEqual({ id: 'clientFile', params: { clientId: 1, tab: 'deadlines' } })
    expect(screen.getByRole('table', { name: 'Your open tasks' })).toBeTruthy()
    expect(screen.getByText('Free trial, 41 days left (until 6 Dec 2026).')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show as a table' })).toBeTruthy()
    // C15.13: the chart covers only the next 12 months, so its caption says so.
    expect(screen.getByText('Open deadlines due in the next 12 months, by month. Choose a month to open it.')).toBeTruthy()
  })

  it('gives the to-fix count on the Data issues line whenever there is one', async () => {
    let issues: HomeSummary['issues'] = { open: 0, needFixing: 2 }
    installBridge({ 'home.summary': () => ok(home({ issues })), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<HomeScreen />)
    // None open, two errors in progress: the count still shows, not the all-clear.
    await screen.findByText('2 data issues to fix, all in progress.')
    expect(screen.queryByText('No open data issues.')).toBeNull()
    cleanup()
    issues = { open: 2, needFixing: 1 }
    renderWithApp(<HomeScreen />)
    await screen.findByText('2 open data issues, 1 to fix.')
    cleanup()
    issues = { open: 0, needFixing: 0 }
    renderWithApp(<HomeScreen />)
    await screen.findByText('No open data issues.')
  })

  it('offers Security on the Database line only to the roles its route admits (OD-3)', async () => {
    const asRole = (role: 'partner' | 'manager' | 'staff') => () =>
      ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { ...PARTNER, id: role === 'partner' ? 1 : 3, name: role === 'partner' ? 'Pat Partner' : 'Sam Staff', role }, firmName: 'Alder & Birch LLP' })
    for (const role of ['partner', 'manager'] as const) {
      installBridge({ 'auth.status': asRole(role), 'home.summary': () => ok(home()), 'licence.status': () => ok({ readOnly: false }) })
      renderWithApp(<HomeScreen />)
      const status = await screen.findByRole('region', { name: 'This PC and the practice' })
      await userEvent.click(await within(status).findByRole('button', { name: 'Security' }))
      expect(useRouter.getState().location.id).toBe('security')
      cleanup()
      useRouter.getState().reset()
    }
    installBridge({ 'auth.status': asRole('staff'), 'home.summary': () => ok(home()), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<HomeScreen />)
    await screen.findByRole('heading', { level: 1, name: /Sam$/ })
    const status = screen.getByRole('region', { name: 'This PC and the practice' })
    expect(within(status).getByText('Database')).toBeTruthy()
    expect(within(status).queryByRole('button', { name: 'Security' })).toBeNull()
    expect(within(status).getByRole('button', { name: 'Licence' })).toBeTruthy()
    expect(within(status).getByRole('button', { name: 'Data issues' })).toBeTruthy()
  })

  it('walks a new practice through its first day', async () => {
    installBridge({ 'home.summary': () => ok(home({ firstDay: true, clients: { live: 0, noLonger: 0, mine: 0 } })), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<HomeScreen />)
    await screen.findByText('Welcome to AETERNA CRM')
    await userEvent.click(screen.getByRole('button', { name: 'Import the master workbook' }))
    expect(useRouter.getState().location.id).toBe('import')
    expect(screen.getByRole('button', { name: 'Add a client' })).toBeTruthy()
  })

  it('says when it can’t load, with Try again', async () => {
    let fail = true
    installBridge({ 'home.summary': () => (fail ? refuse('internal', 'Something went wrong.') : ok(home())), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<HomeScreen />)
    await screen.findByText('Home couldn’t be loaded')
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByTestId('home-figures')
  })
})

describe('Activity → Notifications', () => {
  it('lists them in groups, marks one done, and shows the empty state after', async () => {
    // Today and Yesterday are worked out from the clock in London, so the clock (Date only) is set to noon on TODAY, a GMT day.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T12:00:00Z`))
    let items = [notification({}), notification({ id: 2, kind: 'tasks.due', group: 'tasks', severity: 'warning', title: 'Task due today: Chase the bank', createdAt: '2026-10-26T08:00:00.000Z', route: 'tasks', routeParams: { task: 20 } })]
    const bridge = installBridge({
      'notifications.list': () => ok(items),
      'notifications.count': () => ok(counts({ open: items.length, urgent: items.filter((n) => n.severity === 'danger').length })),
      'notifications.refresh': () => ok({ ...counts({ open: items.length }), created: [], resolved: 0 }),
      'notifications.markRead': () => ok(counts({ open: items.length })),
      'notifications.markDone': (req) => {
        const ids = (req as { ids: number[] | 'all' }).ids
        const before = items.length
        items = ids === 'all' ? [] : items.filter((n) => !ids.includes(n.id))
        return ok({ done: before - items.length, ...counts({ open: items.length }) })
      }
    })
    renderWithApp(<ActivityScreen params={{ tab: 'notifications' }} />)
    await screen.findByText('VAT return overdue: Alder Bakeries Ltd')
    expect(screen.getByRole('region', { name: 'Urgent' })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Yesterday' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Open: Task due today: Chase the bank' }))
    expect(useRouter.getState().location).toEqual({ id: 'tasks', params: { task: 20 } })
    await userEvent.click(screen.getByRole('button', { name: 'Mark done: VAT return overdue: Alder Bakeries Ltd' }))
    await waitFor(() => expect(callsTo(bridge, 'notifications.markDone')).toEqual([{ ids: [1] }]))
    await userEvent.click(screen.getByRole('button', { name: /^Tasks/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark these done' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Mark them done' }))
    await screen.findByText('Nothing needs your attention')
    expect(callsTo(bridge, 'notifications.markRead').length).toBeGreaterThan(0)
  })
})

describe('the bell', () => {
  it('shows the count, opens the panel with the newest and marks all done', async () => {
    let items = [notification({})]
    const bridge = installBridge({
      'notifications.count': () => ok(counts({ open: items.length, unread: items.length, urgent: items.length })),
      'notifications.settings': () => ok(settings()),
      'notifications.list': () => ok(items),
      'notifications.refresh': () => ok({ ...counts({ open: items.length }), created: [], resolved: 0 }),
      'notifications.markRead': () => ok(counts({ open: items.length })),
      'notifications.markDone': () => {
        items = []
        return ok({ done: 1, ...counts() })
      }
    })
    renderWithApp(<NotificationBell />)
    const bell = await screen.findByRole('button', { name: 'Notifications: 1 needs attention, 1 urgent' })
    expect(screen.getByTestId('notification-count').textContent).toBe('1')
    await userEvent.click(bell)
    const panel = await screen.findByRole('dialog', { name: 'Notifications' })
    await within(panel).findByText('VAT return overdue: Alder Bakeries Ltd')
    await waitFor(() => expect(callsTo(bridge, 'notifications.markRead')).toHaveLength(1))
    await userEvent.click(within(panel).getByRole('button', { name: 'Mark all done' }))
    await waitFor(() => expect(callsTo(bridge, 'notifications.markDone')).toEqual([{ ids: 'all' }]))
    await within(panel).findByText('You’re all caught up.')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('shows a problem with Try again when the panel’s list can’t be read', async () => {
    let readable = false
    const bridge = installBridge({
      'notifications.count': () => ok(counts({ open: 1, unread: 1, urgent: 1 })),
      'notifications.settings': () => ok(settings()),
      'notifications.list': () => (readable ? ok([notification({})]) : refuse('unavailable', 'The database is busy.')),
      'notifications.refresh': () => ok({ ...counts({ open: 1 }), created: [], resolved: 0 }),
      'notifications.markRead': () => ok(counts({ open: 1 }))
    })
    renderWithApp(<NotificationBell />)
    await userEvent.click(await screen.findByRole('button', { name: 'Notifications: 1 needs attention, 1 urgent' }))
    const panel = await screen.findByRole('dialog', { name: 'Notifications' })
    const problem = await within(panel).findByRole('alert')
    expect(within(problem).getByText('The notifications couldn’t be read')).toBeTruthy()
    expect(within(problem).getByText('The database is busy.')).toBeTruthy()
    const before = callsTo(bridge, 'notifications.list').length
    readable = true
    await userEvent.click(within(problem).getByRole('button', { name: 'Try again' }))
    await within(panel).findByText('VAT return overdue: Alder Bakeries Ltd')
    expect(within(panel).queryByRole('alert')).toBeNull()
    expect(callsTo(bridge, 'notifications.list').length).toBeGreaterThan(before)
  })
})

describe('the calendar', () => {
  it('draws the month, moves with the keyboard, and lists a day', async () => {
    const range: CalendarRange = { from: '2026-09-28', to: '2026-11-01', today: TODAY, deadlines: [deadline({})], tasks: [task({})] }
    installBridge({ 'calendar.range': () => ok(range), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<CalendarScreen params={{}} />)
    await screen.findByText('1 deadline and 1 task this month.')
    const today = screen.getByTestId(`calendar-day-${TODAY}`)
    expect(today.getAttribute('aria-label')).toBe('Tuesday 27 October 2026: 1 task')
    expect(screen.getByTestId('calendar-day-2026-10-29').getAttribute('aria-label')).toBe('Thursday 29 October 2026: 1 deadline')
    today.focus()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId('calendar-day-2026-10-29')))
    await userEvent.keyboard('{Enter}')
    const list = await screen.findByTestId('calendar-day-list')
    expect(within(list).getByText('Annual accounts · Year ending 31 Mar 2026')).toBeTruthy()
    await userEvent.keyboard('{PageDown}')
    await screen.findByText('November 2026')
    await userEvent.click(screen.getByRole('radio', { name: 'Week' }))
    await screen.findByText(/^Week of /)
  })

  it('draws the days loading, not empty, until the range is read', async () => {
    const range: CalendarRange = { from: '2026-09-28', to: '2026-11-01', today: TODAY, deadlines: [deadline({})], tasks: [] }
    let answer: (value: unknown) => void = () => undefined
    installBridge({ 'calendar.range': () => new Promise((resolve) => (answer = resolve)), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<CalendarScreen params={{}} />)
    await screen.findByText('Reading the deadlines and tasks…')
    const day = screen.getByTestId('calendar-day-2026-10-29')
    expect(day.getAttribute('data-loading')).toBe('true')
    expect(day.getAttribute('aria-label')).toBe('Thursday 29 October 2026')
    expect(screen.getByRole('table').getAttribute('aria-busy')).toBe('true')
    expect(screen.queryByText('Nothing falls due on this day')).toBeNull()
    expect(screen.getByText('Reading this day’s deadlines and tasks…')).toBeTruthy()
    answer(ok(range))
    await screen.findByText('1 deadline this month.')
    expect(screen.getByTestId('calendar-day-2026-10-29').getAttribute('data-loading')).toBeNull()
    expect(screen.getByTestId('calendar-day-2026-10-29').getAttribute('aria-label')).toBe('Thursday 29 October 2026: 1 deadline')
    expect(screen.getByRole('table').getAttribute('aria-busy')).toBe('false')
  })

  it('says when the range can’t be read, with Try again', async () => {
    let fail = true
    const range: CalendarRange = { from: '2026-09-28', to: '2026-11-01', today: TODAY, deadlines: [], tasks: [] }
    installBridge({ 'calendar.range': () => (fail ? refuse('internal', 'Something went wrong.') : ok(range)), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<CalendarScreen params={{}} />)
    await screen.findByText('The calendar couldn’t be read')
    expect(screen.queryByTestId(`calendar-day-${TODAY}`)).toBeNull()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Nothing open falls due this month.')
  })
})

describe('Settings → Notifications', () => {
  it('shows the choices and saves a change', async () => {
    const bridge = installBridge({ 'notifications.settings': () => ok(settings()), 'notifications.saveSettings': (req) => ok(settings(req as never)), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<NotificationsSection />)
    await screen.findByText('Your notifications')
    await userEvent.click(screen.getByRole('switch', { name: 'Tell me about tasks' }))
    await waitFor(() => expect(callsTo(bridge, 'notifications.saveSettings')).toEqual([{ personal: { tasks: false } }]))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Announce deadlines' }), '60')
    await waitFor(() => expect(callsTo(bridge, 'notifications.saveSettings')).toHaveLength(2))
    expect(callsTo(bridge, 'notifications.saveSettings')[1]).toEqual({ practice: { deadlineDays: 60 } })
  })

  /** Draws the section on a platform, set as main.tsx sets it (undefined: a page it has not run on), and gives the line under the desktop switch. */
  async function desktopLine(platform: string | undefined, practiceDesktop = true): Promise<string | null> {
    if (platform) document.documentElement.dataset.platform = platform
    installBridge({ 'notifications.settings': () => ok(settings({ practice: { deadlineDays: 30, summariseAbove: 5, desktop: practiceDesktop } })), 'licence.status': () => ok({ readOnly: false }) })
    renderWithApp(<NotificationsSection />)
    const desktop = await screen.findByRole('switch', { name: 'Desktop notifications when AETERNA CRM isn’t in front' })
    return document.getElementById(desktop.getAttribute('aria-describedby') ?? '')?.textContent ?? null
  }
  afterEach(() => {
    delete document.documentElement.dataset.platform
  })

  it.each([['win32'], ['linux'], [undefined]])('says Windows shows a desktop notification, word for word as before the Mac build (platform %s)', async (platform) => {
    expect(await desktopLine(platform)).toBe('Shown by Windows; clicking one brings the app forward on your notifications.')
    expect(screen.getByTestId('notifications-section').textContent).not.toContain('macOS')
  })

  it('says macOS shows them on a Mac (P9.66b), and changes no other line', async () => {
    expect(await desktopLine('darwin')).toBe('Shown by macOS; clicking one brings the app forward on your notifications.')
    const mac = screen.getByTestId('notifications-section').textContent ?? ''
    expect(mac).not.toContain('Shown by Windows')
    cleanup()
    delete document.documentElement.dataset.platform
    await desktopLine('win32')
    expect(mac.replace('Shown by macOS;', 'Shown by Windows;')).toBe(screen.getByTestId('notifications-section').textContent)
  })

  it.each([['win32'], ['darwin']])('names no operating system when the practice has desktop notifications off (platform %s)', async (platform) => {
    expect(await desktopLine(platform, false)).toBe('Turned off for the whole practice by a partner or manager.')
  })
})
