// @vitest-environment jsdom
/**
 * Settings → Your sign-in's Touch ID choice (OD-133 (b), P9.68k): shown only
 * on a Mac (html[data-platform='darwin']) whose macOS can ask, off by
 * default, and saved through touchId.setChoice. On Windows the section is as
 * it was: no block, and touchId.setting is never called. Made-up people only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Account, SecondFactorStatus, TouchIdSetting } from '@shared/contracts/auth'
import AccountSection from '@renderer/screens/settings/AccountSection'
import { callsTo, installBridge, ok, renderWithApp, type FakeBridge } from './kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
  delete document.documentElement.dataset.platform
})

const at = '2026-12-11T09:00:00.000Z'
const ACCOUNT: Account = {
  id: 3,
  username: 'sam.staff',
  name: 'Sam Staff',
  email: null,
  role: 'staff',
  createdAt: at,
  lastSignInAt: at,
  passwordChangedAt: null,
  idle: { practiceMinutes: 30, ownMinutes: null, effectiveMinutes: 30 },
  recentSignIns: []
}
const OFF: SecondFactorStatus = { on: false, settingUp: false, turnedOnAt: null }

function bridge(setting: TouchIdSetting): FakeBridge {
  let current = setting
  return installBridge({
    'account.get': () => ok(ACCOUNT),
    'account.secondFactor': () => ok(OFF),
    'touchId.setting': () => ok(current),
    'touchId.setChoice': (req) => {
      current = { available: true, on: (req as { on: boolean }).on }
      return ok(current)
    }
  })
}

describe('Touch ID on this Mac, in Settings → Your sign-in', () => {
  it('is absent on Windows, and nothing asks for it', async () => {
    document.documentElement.dataset.platform = 'win32'
    const b = bridge({ available: true, on: false })
    renderWithApp(<AccountSection />)
    await screen.findByRole('region', { name: 'When you step away' })
    expect(screen.queryByRole('region', { name: 'Touch ID on this Mac' })).toBeNull()
    expect(callsTo(b, 'touchId.setting')).toEqual([])
  })

  it('is absent on a Mac whose macOS can’t ask for Touch ID', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const b = bridge({ available: false, on: false })
    renderWithApp(<AccountSection />)
    await screen.findByRole('region', { name: 'When you step away' })
    await waitFor(() => expect(callsTo(b, 'touchId.setting')).toHaveLength(1))
    expect(screen.queryByRole('region', { name: 'Touch ID on this Mac' })).toBeNull()
  })

  it('is off by default on a Mac with Touch ID, and turns on and off', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const b = bridge({ available: true, on: false })
    renderWithApp(<AccountSection />)
    const block = await screen.findByRole('region', { name: 'Touch ID on this Mac' })
    const toggle = within(block).getByRole('switch', { name: /Sign me back in with Touch ID/ })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    await userEvent.click(toggle)
    await waitFor(() => expect(callsTo(b, 'touchId.setChoice')).toEqual([{ on: true }]))
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Touch ID on this Mac' })).getByRole('switch').getAttribute('aria-checked')).toBe('true'))
    await userEvent.click(within(screen.getByRole('region', { name: 'Touch ID on this Mac' })).getByRole('switch'))
    await waitFor(() => expect(callsTo(b, 'touchId.setChoice')).toEqual([{ on: true }, { on: false }]))
  })
})
