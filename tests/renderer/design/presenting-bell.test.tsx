// @vitest-environment jsdom
/**
 * P9.74z (M-031, pass 359's review 3): the bell's open panel is drawn in a portal on document.body, outside the
 * title bar's data-private span (P9.74l), so on a Mac its subtitle and its list carry data-private themselves and
 * presenting mode blurs them. Off a Mac the panel is drawn as before, with nothing marked.
 * Every notification here is made up.
 */
import { createRef } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { AppNotification } from '@shared/contracts/insights'
import { NotificationBellView } from '@renderer/components/notifications/NotificationBellView'
import type { NotificationBellState } from '@renderer/components/notifications/useNotificationBell'

const root = document.documentElement

const note = (id: number, client: string): AppNotification => ({
  id,
  kind: 'deadline.due',
  group: 'deadlines',
  severity: 'warning',
  title: `Accounts due for ${client}`,
  body: `${client}'s accounts are due in 7 days.`,
  client: { id, name: client, code: `CL000${id}` },
  route: null,
  routeParams: null,
  audience: null,
  createdAt: '2026-12-01T10:00:00Z',
  readAt: null,
  doneAt: null,
  doneReason: null
})

/** The bell with its panel open, holding two made-up clients' notifications. */
function openBell(): void {
  const state: NotificationBellState = {
    buttonRef: createRef<HTMLButtonElement>(),
    panelRef: createRef<HTMLElement>(),
    summary: '2 need attention',
    label: 'Notifications: 2 need attention',
    badge: { text: '2', urgent: false },
    panelOpen: true,
    toggle: () => undefined,
    close: () => undefined,
    top: 48,
    list: { state: 'ready', items: [note(1, 'Made Up Trading Ltd'), note(2, 'Sample Holdings Ltd')] },
    markAllDone: { run: () => undefined, busy: false },
    open: () => undefined,
    markDone: () => undefined,
    busy: false,
    seeAllLabel: 'See all notifications',
    seeAll: () => undefined
  }
  render(<NotificationBellView {...state} />)
}

afterEach(() => {
  cleanup()
  delete root.dataset.platform
})

describe('the bell’s open panel on a Mac (P9.74z)', () => {
  it('marks its subtitle and every notification private, though the panel is drawn outside the title bar', () => {
    root.dataset.platform = 'darwin'
    openBell()
    const panel = screen.getByTestId('notification-panel')
    // Drawn on document.body, so the title bar's data-private span doesn't hold it.
    expect(panel.parentElement).toBe(document.body)
    expect(panel.closest('[data-private]')).toBeNull()
    expect(screen.getByText('2 need attention').closest('[data-private]')).not.toBeNull()
    const items = panel.querySelectorAll('li')
    expect(items).toHaveLength(2)
    for (const item of items) expect(item.closest('[data-private]')).not.toBeNull()
    for (const name of ['Made Up Trading Ltd', 'Sample Holdings Ltd']) {
      for (const el of screen.getAllByText(name, { exact: false })) expect(el.closest('[data-private]')).not.toBeNull()
    }
    // The way round the panel stays readable.
    expect(screen.getByRole('heading', { name: 'Notifications' }).closest('[data-private]')).toBeNull()
    expect(screen.getByTestId('notification-see-all').closest('[data-private]')).toBeNull()
    expect(screen.getByTestId('notification-all-done').closest('[data-private]')).toBeNull()
  })
})

describe('the bell’s open panel off a Mac (P9.74z)', () => {
  it.each([['win32'], ['linux'], [undefined]])('marks nothing private (%s)', (platform) => {
    if (platform) root.dataset.platform = platform
    openBell()
    expect(screen.getByTestId('notification-panel')).toBeTruthy()
    expect(document.body.querySelector('[data-private]')).toBeNull()
  })
})
