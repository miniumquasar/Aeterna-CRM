// @vitest-environment jsdom
/**
 * Use Touch ID on the sign-in card (OD-133 (b), P9.68l): only on a Mac
 * (html[data-platform='darwin']), only after the idle sign-out, and only when
 * the main process offers it for this window's person; the password stays
 * beside it and a refusal falls back to it. On Windows the card is as it was:
 * no button, and neither Touch ID channel is called. The "not offered" case
 * waits for the answer before it looks (P9.68r). Made-up people only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus } from '@shared/contracts/auth'
import { apiQueryKey } from '@renderer/lib/api'
import { SignInScreen } from '@renderer/screens/auth/SignInScreen'
import { setSignOutNotice, useSignOutNotice } from '@renderer/stores/session'
import { callsTo, installBridge, ok, refuse, renderWithApp, type FakeBridge } from './kit'

const signedOut: AuthStatus = { setupNeeded: false, setupComplete: true, signedIn: false, actor: null, firmName: 'Alder & Birch LLP' }
const signedIn: AuthStatus = { ...signedOut, signedIn: true, actor: { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' } }
const FAILED = 'Touch ID didn’t sign you in. Enter your password to carry on.'

afterEach(() => {
  cleanup()
  delete window.aeterna
  delete document.documentElement.dataset.platform
  setSignOutNotice(null)
  window.localStorage.clear()
})

function bridge(offer: boolean, signIn: () => unknown = () => ok(signedIn)): FakeBridge {
  return installBridge({ 'touchId.offer': () => ok({ offer }), 'touchId.signIn': signIn })
}

const touchChannels = (b: FakeBridge): string[] => b.calls.map((c) => c.channel).filter((c) => c.startsWith('touchId.'))

describe('Use Touch ID on the sign-in card', () => {
  it('is never there on Windows, even after the idle sign-out, and nothing asks for it', async () => {
    for (const platform of ['win32', undefined]) {
      if (platform) document.documentElement.dataset.platform = platform
      setSignOutNotice({ kind: 'idle', minutes: 30 })
      const b = bridge(true)
      renderWithApp(<SignInScreen status={signedOut} />)
      expect(await screen.findByText(/You were signed out after 30 minutes without use/)).toBeTruthy()
      expect(screen.queryByRole('button', { name: 'Use Touch ID' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
      expect(touchChannels(b)).toEqual([])
      cleanup()
    }
  })

  it('is never there on a Mac for a first sign-in, nor when the main process doesn’t offer it', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const first = bridge(true)
    renderWithApp(<SignInScreen status={signedOut} />)
    expect(screen.queryByRole('button', { name: 'Use Touch ID' })).toBeNull()
    expect(touchChannels(first)).toEqual([])
    cleanup()
    setSignOutNotice({ kind: 'idle', minutes: 30 })
    const notOffered = bridge(false)
    const { client } = renderWithApp(<SignInScreen status={signedOut} />)
    await waitFor(() => expect(callsTo(notOffered, 'touchId.offer')).toHaveLength(1))
    // The answer has arrived, and given time to render it still shows no button (P9.68r, pass 356 T-T3).
    await waitFor(() => expect(client.getQueryData(apiQueryKey('touchId.offer', undefined))).toEqual({ offer: false }))
    await expect(screen.findByRole('button', { name: 'Use Touch ID' }, { timeout: 250 })).rejects.toThrow()
  })

  it('signs the person back in on a Mac after the idle sign-out, with the password beside it', async () => {
    document.documentElement.dataset.platform = 'darwin'
    setSignOutNotice({ kind: 'idle', minutes: 30 })
    const b = bridge(true)
    renderWithApp(<SignInScreen status={signedOut} />)
    const button = await screen.findByRole('button', { name: 'Use Touch ID' })
    expect(screen.getByLabelText('Password')).toBeTruthy()
    await userEvent.setup().click(button)
    await waitFor(() => expect(callsTo(b, 'touchId.signIn')).toEqual([undefined]))
    await waitFor(() => expect(useSignOutNotice.getState().notice).toBeNull())
    expect(window.localStorage.getItem('aeterna.lastUsername')).toBe('sam.staff')
  })

  it('falls back to the password when Touch ID fails or is cancelled', async () => {
    document.documentElement.dataset.platform = 'darwin'
    setSignOutNotice({ kind: 'idle', minutes: 30 })
    installBridge({ 'touchId.offer': () => ok({ offer: true }), 'touchId.signIn': () => refuse('invalid', FAILED), 'auth.signIn': () => ok(signedIn) })
    renderWithApp(<SignInScreen status={signedOut} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Use Touch ID' }))
    expect((await screen.findByRole('alert')).textContent).toBe(FAILED)
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Password')))
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
  })
})
