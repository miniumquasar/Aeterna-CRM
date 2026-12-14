// @vitest-environment jsdom
/**
 * The licence banner (quiet on the trial and hideable, the reminder, a calm
 * read-only, each leading to the Licence screen; nothing on that screen),
 * the desktop reminder's click, and what other domains use while read-only:
 * useReadOnly, WriteButton and ReadOnlyNote, and a dialog's first focus on
 * its ReadOnlyNote (P4.12aa).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GlassButton, GlassModal } from '@renderer/components/ui'
import { LicenceBanner } from '@renderer/components/licence/LicenceBanner'
import { ReadOnlyNote } from '@renderer/components/licence/ReadOnlyNote'
import { WriteButton } from '@renderer/components/licence/WriteButton'
import { useRouter } from '@renderer/stores/router'
import { installBridge, licenceStatus, ok, renderWithApp } from './kit'

beforeEach(() => {
  window.sessionStorage.clear()
  useRouter.getState().reset()
})
afterEach(() => {
  cleanup()
  delete window.aeterna
})

const readOnly = licenceStatus({ state: 'expired', readOnly: true, validUntil: '2027-10-01', graceEndsOn: '2027-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })

describe('the licence banner', () => {
  it('shows the trial’s days quietly, and hides until next time when asked', async () => {
    installBridge({ 'licence.status': () => ok(licenceStatus()) })
    renderWithApp(<LicenceBanner />)
    const banner = await screen.findByRole('region', { name: 'Licence' })
    expect(banner.textContent).toContain('Free trial: 60 days left')
    expect(banner.getAttribute('data-licence-banner')).toBe('trial')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Hide the trial notice until AETERNA CRM is next opened' }))
    expect(screen.queryByRole('region', { name: 'Licence' })).toBeNull()
    expect(window.sessionStorage.getItem('aeterna.licence.trialBannerHidden')).toBe('1')
  })

  it('reminds from 30 days, and leads partners and managers to key entry', async () => {
    installBridge({ 'licence.status': () => ok(licenceStatus({ state: 'licensed', remind: true, daysRemaining: 12, validUntil: '2027-10-01', licensedTo: 'Alder & Birch LLP' })) })
    renderWithApp(<LicenceBanner />)
    expect((await screen.findByRole('region', { name: 'Licence' })).textContent).toContain('The licence ends in 12 days')
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Enter a licence key' }))
    expect(useRouter.getState().location.id).toBe('licence')
  })

  it('is calm about read-only, and staff are led to see the licence', async () => {
    installBridge({ 'licence.status': () => ok(readOnly) }, 'staff')
    renderWithApp(<LicenceBanner />)
    const banner = await screen.findByRole('region', { name: 'Licence' })
    expect(banner.textContent).toContain('The licence ended on 1 Oct 2027, so AETERNA CRM is read-only')
    expect(banner.textContent).toContain('Everything can still be viewed')
    expect(await screen.findByRole('button', { name: 'See the licence' })).toBeTruthy()
    // The trial notice's Hide is only for the trial.
    expect(screen.queryByRole('button', { name: /Hide/ })).toBeNull()
  })

  it('says nothing while a licence has more than 30 days, or on the Licence screen', async () => {
    const bridge = installBridge({ 'licence.status': () => ok(licenceStatus({ state: 'licensed', daysRemaining: 200 })) })
    const { container } = renderWithApp(<LicenceBanner />)
    await waitFor(() => expect(bridge.calls.some((c) => c.channel === 'licence.status')).toBe(true))
    expect(container.textContent).toBe('')
    cleanup()
    installBridge({ 'licence.status': () => ok(readOnly) })
    act(() => useRouter.getState().navigate('licence'))
    const again = renderWithApp(<LicenceBanner />)
    await new Promise((r) => setTimeout(r, 20))
    expect(again.container.textContent).toBe('')
  })

  it('opens the Licence screen when a desktop reminder is clicked', async () => {
    const bridge = installBridge({ 'licence.status': () => ok(licenceStatus()) })
    renderWithApp(<LicenceBanner />)
    await screen.findByRole('region', { name: 'Licence' })
    act(() => bridge.fire('licence.reminderOpened', { at: '2026-10-02T10:00:00Z' }))
    expect(useRouter.getState().location.id).toBe('licence')
  })
})

describe('saving while read-only', () => {
  it('lets a WriteButton work while changes are allowed', async () => {
    installBridge({ 'licence.status': () => ok(licenceStatus()) })
    const add = vi.fn()
    renderWithApp(<WriteButton onClick={add}>Add client</WriteButton>)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add client' }))
    expect(add).toHaveBeenCalledOnce()
  })

  it('has a WriteButton say why instead of saving, still reachable by keyboard', async () => {
    installBridge({ 'licence.status': () => ok(readOnly) })
    const add = vi.fn()
    renderWithApp(<WriteButton onClick={add}>Add client</WriteButton>)
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add client' }).getAttribute('aria-disabled')).toBe('true'))
    const button = screen.getByRole('button', { name: 'Add client' })
    const user = userEvent.setup()
    await user.tab()
    expect(document.activeElement).toBe(button)
    expect((await screen.findByRole('tooltip')).textContent).toMatch(/^AETERNA CRM is read-only because the licence ended on 1 Oct 2027/)
    await user.keyboard('{Enter}')
    expect(add).not.toHaveBeenCalled()
  })

  it('shows a ReadOnlyNote only while read-only, saying what can’t be done', async () => {
    installBridge({ 'licence.status': () => ok(readOnly) }, 'manager')
    renderWithApp(<ReadOnlyNote what="add clients" />)
    expect(await screen.findByText(/You can’t add clients while the licence has ended: AETERNA CRM is read-only/)).toBeTruthy()
    expect(await screen.findByRole('button', { name: 'Enter a licence key' })).toBeTruthy()
    cleanup()
    installBridge({ 'licence.status': () => ok(licenceStatus()) })
    const { container } = renderWithApp(<ReadOnlyNote what="add clients" />)
    await new Promise((r) => setTimeout(r, 20))
    expect(container.textContent).toBe('')
  })

  it('keeps a dialog’s first focus on its ReadOnlyNote, not on the field marked below it', async () => {
    installBridge({ 'licence.status': () => ok(readOnly) }, 'manager')
    function Contact(): JSX.Element {
      const [open, setOpen] = useState(false)
      return (
        <>
          <ReadOnlyNote what="change contacts" />
          <GlassButton onClick={() => setOpen(true)}>Open the contact</GlassButton>
          <GlassModal open={open} onClose={() => setOpen(false)} title="Edit contact">
            <ReadOnlyNote what="change contacts" />
            <input aria-label="Name" data-autofocus />
          </GlassModal>
        </>
      )
    }
    renderWithApp(<Contact />)
    // The note on the page has the licence status loaded before the dialog opens, as the banner has in the app.
    await screen.findByRole('button', { name: 'Enter a licence key' })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the contact' }))
    const dialog = await screen.findByRole('dialog', { name: 'Edit contact' })
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Enter a licence key' }))
  })
})
