// @vitest-environment jsdom
/**
 * About and help on screen: this copy, the licence, the guides, the support
 * form, What's new and the font notices.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import AboutScreen from '@renderer/screens/about/AboutScreen'
import { toast } from '@renderer/stores/toast'
import { installBridge, licenceStatus, ok, renderWithApp } from '../licence/kit'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const info = {
  productName: 'AETERNA CRM',
  version: '1.0.0',
  electron: '41.2.1',
  chrome: '144.0.0.0',
  node: '22.22.0',
  platform: 'win32',
  arch: 'x64',
  packaged: true,
  dataFolder: 'C:\\data',
  licenceHolder: 'Alder & Co'
}

function setUp(): ReturnType<typeof installBridge> {
  return installBridge({
    'system.info': () => ok(info),
    'licence.status': () => ok(licenceStatus({ state: 'licensed', licensedTo: 'Alder & Co', validUntil: '2027-10-01', daysRemaining: 340, periodDays: 365 }))
  })
}

describe('About and help', () => {
  it('shows the version, whose licence it is, the guides, what’s new and the font notices', async () => {
    setUp()
    renderWithApp(<AboutScreen />)
    expect(screen.getByRole('heading', { level: 1, name: 'About and help' })).toBeTruthy()
    await waitFor(() => expect(screen.getByTestId('about-version').textContent).toBe('1.0.0'))
    expect(screen.getByTestId('about-licensed-to').textContent).toBe('Licensed to Alder & Co')
    expect(screen.getByText(/Electron 41\.2\.1/)).toBeTruthy()
    expect(within(screen.getByTestId('about-guides')).getAllByRole('listitem').length).toBeGreaterThan(5)
    expect(within(screen.getByTestId('whats-new')).getByText('This version')).toBeTruthy()
    expect(screen.getByTestId('about-notices-where').textContent).toContain(
      'The full list, with each one’s licence, is in THIRD-PARTY-NOTICES.txt in the folder the app is installed in, beside Electron’s licence (LICENSE.electron.txt) and Chromium’s notices (LICENSES.chromium.html).'
    )
    const notices = screen.getByTestId('about-notices')
    expect(within(notices).getByText(/Inter — SIL Open Font License/)).toBeTruthy()
    expect(within(notices).getByText(/Source Serif 4 — SIL Open Font License/)).toBeTruthy()
    expect(notices.textContent).toContain('SIL OPEN FONT LICENSE')
    expect(screen.getByTestId('about-download-page').getAttribute('href')).toMatch(/^https:\/\/bitopi\.co\.uk/)
    expect(screen.getByText('info@bitopi.co.uk').getAttribute('href')).toMatch(/^mailto:info@bitopi\.co\.uk/)
  })

  it('refuses an empty support message, then writes the email for the mail app', async () => {
    setUp()
    const opened: string[] = []
    vi.spyOn(window, 'open').mockImplementation((url) => {
      opened.push(String(url))
      return null
    })
    const user = userEvent.setup()
    renderWithApp(<AboutScreen />)
    await waitFor(() => expect(screen.getByTestId('about-version').textContent).toBe('1.0.0'))
    await user.click(screen.getByTestId('support-write'))
    expect(screen.getByText('Say what happened, or what you’d like to know, first.')).toBeTruthy()
    expect(opened).toEqual([])
    await user.type(screen.getByTestId('support-message'), 'The pensions register will not save.')
    await user.click(screen.getByTestId('support-write'))
    expect(opened).toHaveLength(1)
    const url = decodeURIComponent(opened[0])
    expect(url.startsWith('mailto:info@bitopi.co.uk?subject=AETERNA CRM support: Something isn’t working')).toBe(true)
    expect(url).toContain('The pensions register will not save.')
    expect(url).toContain('From: Pat Partner, Alder & Co')
    expect(url).toContain('AETERNA CRM 1.0.0')
    expect(url).not.toContain('C:\\data')
    expect(screen.getByTestId('support-note').textContent).toContain('Your mail app should open now')
  })

  it('copies this copy’s details to the clipboard', async () => {
    setUp()
    // user-event installs its own clipboard, which the test reads back.
    const user = userEvent.setup()
    renderWithApp(<AboutScreen />)
    await waitFor(() => expect(screen.getByTestId('about-version').textContent).toBe('1.0.0'))
    await user.click(screen.getByTestId('about-copy-details'))
    await waitFor(() => expect(screen.getByTestId('about-copy-details').textContent).toContain('Copied'))
    const written = await navigator.clipboard.readText()
    expect(written).toContain('AETERNA CRM 1.0.0')
    expect(written).toContain('Licence: licensed to Alder & Co')
  })

  it('shows the support number as text with a Copy button, and no tel: link', async () => {
    setUp()
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    const { container } = renderWithApp(<AboutScreen />)
    await waitFor(() => expect(screen.getByTestId('about-version').textContent).toBe('1.0.0'))
    const phone = screen.getByTestId('support-phone')
    expect(phone.textContent).toBe('07555 221010')
    expect(phone.tagName).not.toBe('A')
    expect(container.querySelector('a[href^="tel:"]')).toBeNull()
    expect(screen.queryByRole('link', { name: /07555/ })).toBeNull()
    await user.click(screen.getByTestId('support-copy-phone'))
    await waitFor(async () => expect(await navigator.clipboard.readText()).toBe('07555 221010'))
    expect(success).toHaveBeenCalledWith('The support number is on the clipboard.')
  })
})
