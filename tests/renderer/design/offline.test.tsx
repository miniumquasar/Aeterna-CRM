// @vitest-environment jsdom
/**
 * P9.74o (M-068): on a Mac, navigator.onLine and the window's online and offline events drive an Offline badge in the
 * title bar, which says the HMRC and Companies House checks wait until the Mac is back online (P9.75h, P9.75i). Off a
 * Mac the badge is never drawn and no listener is added.
 */
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TitleBar } from '@renderer/components/layout/TitleBar'
import { OFFLINE_HOLD } from '@renderer/components/layout/TitleBarView'

vi.mock('@renderer/lib/api', () => ({ useApiQuery: () => ({ data: { licenceHolder: 'Holder & Co' } }) }))
vi.mock('@renderer/components/notifications/NotificationBell', () => ({
  NotificationBell: (): JSX.Element => <button type="button" aria-label="Notifications" />
}))

const root = document.documentElement
let online = true

/** Takes the machine off the network or puts it back, as Chromium does: navigator.onLine changes, then the event. */
function goOnline(next: boolean): void {
  online = next
  act(() => {
    window.dispatchEvent(new Event(next ? 'online' : 'offline'))
  })
}

/** The online and offline types a spy on window's add or remove was called with. */
function listenersFor(spy: { mock: { calls: unknown[][] } }): string[] {
  return spy.mock.calls.map((call: unknown[]) => String(call[0])).filter((type: string) => type === 'online' || type === 'offline')
}

let added: { mock: { calls: unknown[][] } }
let removed: { mock: { calls: unknown[][] } }

beforeEach(() => {
  online = true
  vi.spyOn(window.navigator, 'onLine', 'get').mockImplementation(() => online)
  added = vi.spyOn(window, 'addEventListener')
  removed = vi.spyOn(window, 'removeEventListener')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete root.dataset.platform
})

const bar = (): ReturnType<typeof render> => render(<TitleBar firmName="Firm" onOpenPalette={() => undefined} />)

describe('the Offline badge off a Mac (P9.74o)', () => {
  it.each([['win32'], ['linux'], [undefined]])('is never drawn, offline or not, and nothing listens (%s)', (platform) => {
    if (platform) root.dataset.platform = platform
    online = false
    const { unmount } = bar()
    expect(screen.queryByTestId('offline-badge')).toBeNull()
    expect(screen.queryByText('Offline')).toBeNull()
    goOnline(true)
    goOnline(false)
    expect(screen.queryByTestId('offline-badge')).toBeNull()
    unmount()
    expect(listenersFor(added)).toEqual([])
    expect(listenersFor(removed)).toEqual([])
  })
})

describe('the Offline badge on a Mac (P9.74o)', () => {
  beforeEach(() => {
    root.dataset.platform = 'darwin'
  })

  it('shows while the Mac is offline and goes when it is back online', () => {
    bar()
    expect(screen.queryByTestId('offline-badge')).toBeNull()
    goOnline(false)
    const badge = screen.getByTestId('offline-badge')
    expect(badge.textContent).toContain('Offline')
    goOnline(true)
    expect(screen.queryByTestId('offline-badge')).toBeNull()
  })

  it('shows at once when the bar is drawn while the Mac is already offline', () => {
    online = false
    bar()
    expect(screen.getByTestId('offline-badge')).toBeTruthy()
  })

  it('says the HMRC and Companies House checks wait, on hover and to a screen reader', () => {
    online = false
    bar()
    const badge = screen.getByTestId('offline-badge')
    expect(OFFLINE_HOLD).toBe('HMRC and Companies House checks wait until the Mac is back online.')
    expect(badge.getAttribute('title')).toBe(OFFLINE_HOLD)
    expect(badge.getAttribute('role')).toBe('status')
    expect(badge.textContent).toBe(`Offline${OFFLINE_HOLD}`)
    // Outside the drag region, so the hover hint can show.
    expect(badge.className).toContain('no-drag')
  })

  it('listens for online and offline while the bar is drawn, and stops when it goes', () => {
    const { unmount } = bar()
    expect(listenersFor(added).sort()).toEqual(['offline', 'online'])
    unmount()
    expect(listenersFor(removed).sort()).toEqual(['offline', 'online'])
  })
})
