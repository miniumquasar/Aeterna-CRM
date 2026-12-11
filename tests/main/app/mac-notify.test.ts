/**
 * P9.76: the Mac notification helper (app/mac-notify.ts). On a Mac a notice
 * is silent unless it is 'danger' (M-133), and the first time in a run that
 * macOS doesn't show one, one start-up notice says so and the bell still
 * lists them (M-135, OD-136). Off a Mac it adds nothing, so Windows keeps
 * today's notifications exactly.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NOTIFICATIONS_MISSING_NOTICE, macNotificationOptions, notificationsMissing, resetNotificationsMissing } from '@main/app/mac-notify'
import { clearStartupNotices, startupNotices } from '@main/app/notices'

beforeEach(() => {
  resetNotificationsMissing()
  clearStartupNotices()
})

afterEach(() => {
  resetNotificationsMissing()
  clearStartupNotices()
})

describe('the options a notice adds (macNotificationOptions)', () => {
  it('on a Mac makes every notice silent except a danger one', () => {
    expect(macNotificationOptions('danger', 'darwin')).toEqual({ silent: false })
    expect(macNotificationOptions('warning', 'darwin')).toEqual({ silent: true })
    expect(macNotificationOptions('info', 'darwin')).toEqual({ silent: true })
    expect(macNotificationOptions('success', 'darwin')).toEqual({ silent: true })
    // A notice that carries no severity is silent too.
    expect(macNotificationOptions(undefined, 'darwin')).toEqual({ silent: true })
  })

  it('adds nothing off a Mac, whatever the severity, so Windows keeps exactly { title, body }', () => {
    for (const platform of ['win32', 'linux'] as const) {
      for (const severity of ['danger', 'warning', 'info', 'success', undefined] as const) {
        expect(macNotificationOptions(severity, platform), `${platform} ${String(severity)}`).toStrictEqual({})
      }
    }
  })
})

describe('the one fallback (notificationsMissing)', () => {
  it('on a Mac adds one start-up notice the first time in a run, and nothing after', () => {
    notificationsMissing('darwin')
    expect(startupNotices()).toEqual([{ level: 'info', message: NOTIFICATIONS_MISSING_NOTICE, at: expect.any(String) }])
    expect(NOTIFICATIONS_MISSING_NOTICE).toBe('macOS isn’t showing AETERNA CRM’s notices on the desktop. The bell still lists them.')
    notificationsMissing('darwin')
    notificationsMissing('darwin')
    expect(startupNotices()).toHaveLength(1)
  })

  it('adds nothing off a Mac, and doesn’t use up the Mac’s one notice', () => {
    notificationsMissing('win32')
    notificationsMissing('linux')
    expect(startupNotices()).toEqual([])
    // The flag is still clear: a Mac's first failure would still be told.
    notificationsMissing('darwin')
    expect(startupNotices()).toHaveLength(1)
  })
})
