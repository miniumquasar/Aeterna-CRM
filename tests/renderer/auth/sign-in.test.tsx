// @vitest-environment jsdom
/**
 * The sign-in screen: the firm's name, the server's answers shown plainly
 * (wrong password as an alert, a locked account and access turned off as
 * their own notes), Show password and Caps Lock, the note after an idle
 * sign-out, choosing your own password after a temporary one, and joining
 * with an invitation code. While the practice's data is closed, the one line
 * under the form in its tone, worded only from `practiceData` (07 §53.10).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus } from '@shared/contracts/auth'
import { SignInScreen } from '@renderer/screens/auth/SignInScreen'
import { setSignOutNotice } from '@renderer/stores/session'
import { callsTo, installBridge, ok, refuse, renderWithApp } from './kit'

const signedOut: AuthStatus = { setupNeeded: false, setupComplete: true, signedIn: false, actor: null, firmName: 'Alder & Birch LLP' }
const closed = (practiceData: NonNullable<AuthStatus['practiceData']>): AuthStatus => ({ ...signedOut, practiceData })

afterEach(() => {
  cleanup()
  delete window.aeterna
  setSignOutNotice(null)
  window.localStorage.clear()
})

describe('the sign-in screen', () => {
  it('shows the firm and says plainly when the password is wrong', async () => {
    const bridge = installBridge({ 'auth.signIn': () => refuse('invalid', 'That username and password don’t match. Check them and try again.') })
    renderWithApp(<SignInScreen status={signedOut} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Alder & Birch LLP' })).toBeTruthy()
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Username'), 'sam.staff')
    await user.type(screen.getByLabelText('Password'), 'wrong one')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/don’t match/)
    expect(callsTo(bridge, 'auth.signIn')).toEqual([{ username: 'sam.staff', password: 'wrong one' }])
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('')
  })

  it('asks for both fields before trying', async () => {
    const bridge = installBridge({})
    renderWithApp(<SignInScreen status={signedOut} />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByText('Enter your username and password.')).toBeTruthy()
    expect(callsTo(bridge, 'auth.signIn')).toEqual([])
  })

  it('shows a locked account as its own clear note', async () => {
    installBridge({ 'auth.signIn': () => refuse('locked', 'This account is locked after too many wrong passwords. Ask a partner to unlock it in Settings → People.') })
    renderWithApp(<SignInScreen status={signedOut} />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Username'), 'sam.staff')
    await user.type(screen.getByLabelText('Password'), 'anything at all')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const note = await screen.findByRole('alert')
    expect(note.textContent).toBe('This account is locked after too many wrong passwords. Ask a partner to unlock it in Settings → People.')
    expect(within(note).queryByRole('heading')).toBeNull()
  })

  it('shows and hides the password, and says when Caps Lock is on', async () => {
    installBridge({})
    renderWithApp(<SignInScreen status={signedOut} />)
    const input = screen.getByLabelText('Password') as HTMLInputElement
    expect(input.type).toBe('password')
    const toggle = screen.getByRole('button', { name: 'Show password' })
    await userEvent.setup().click(toggle)
    expect(input.type).toBe('text')
    expect(screen.getByRole('button', { name: 'Hide password' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.keyDown(input, { key: 'A', modifierCapsLock: true })
    expect(screen.getByText('Caps Lock is on.')).toBeTruthy()
    fireEvent.keyUp(input, { key: 'a', modifierCapsLock: false })
    expect(screen.queryByText('Caps Lock is on.')).toBeNull()
  })

  it('says why after an idle sign-out, and offers the username used last', async () => {
    installBridge({})
    window.localStorage.setItem('aeterna.lastUsername', 'pat.partner')
    setSignOutNotice({ kind: 'idle', minutes: 30 })
    renderWithApp(<SignInScreen status={signedOut} />)
    expect(screen.getByText('You were signed out after 30 minutes without use. Sign in to carry on.')).toBeTruthy()
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('pat.partner')
    expect(document.activeElement).toBe(screen.getByLabelText('Password'))
  })

  it('asks for a password of their own after a temporary one, then signs in', async () => {
    const bridge = installBridge({
      'auth.signIn': () => ok({ ...signedOut, passwordChange: { username: 'sam.staff', name: 'Sam Staff' } }),
      'auth.completePasswordChange': () => ok({ ...signedOut, signedIn: true, actor: { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' } }),
      'auth.status': () => ok(signedOut)
    })
    renderWithApp(<SignInScreen status={signedOut} />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Username'), 'sam.staff')
    await user.type(screen.getByLabelText('Password'), 'temporary pass 1')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeTruthy()
    await user.type(screen.getByLabelText('New password'), 'my own new password')
    await user.type(screen.getByLabelText('New password again'), 'my own new passwor')
    await user.click(screen.getByRole('button', { name: 'Save my password' }))
    expect(screen.getByText('The two passwords don’t match.')).toBeTruthy()
    await user.type(screen.getByLabelText('New password again'), 'd')
    await user.click(screen.getByRole('button', { name: 'Save my password' }))
    await waitFor(() => expect(callsTo(bridge, 'auth.completePasswordChange')).toEqual([{ username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword: 'my own new password' }]))
    await waitFor(() => expect(window.localStorage.getItem('aeterna.lastUsername')).toBe('sam.staff'))
  })

  it('lets an invited person join with their code', async () => {
    const bridge = installBridge({
      'auth.checkInvite': () =>
        ok({ name: 'Jane Smith', email: null, role: 'manager', firmName: 'Alder & Birch LLP', invitedBy: 'Pat Partner', expiresAt: '2026-10-27T09:00:00.000Z', suggestedUsername: 'jane.smith' }),
      'auth.acceptInvite': () => ok({ ...signedOut, signedIn: true }),
      'auth.status': () => ok(signedOut)
    })
    renderWithApp(<SignInScreen status={signedOut} />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'I have an invitation code' }))
    await user.type(screen.getByLabelText('Invitation code'), 'abcd')
    await user.click(screen.getByRole('button', { name: 'Check the code' }))
    expect(screen.getByText(/12 letters and numbers, like ABCD-EFGH-JKMN/)).toBeTruthy()
    await user.type(screen.getByLabelText('Invitation code'), '-efgh-jkmn')
    await user.click(screen.getByRole('button', { name: 'Check the code' }))
    expect(await screen.findByRole('heading', { name: 'Welcome, Jane' })).toBeTruthy()
    expect(screen.getByText('Pat Partner invited you to join Alder & Birch LLP.')).toBeTruthy()
    expect(screen.getByText('You see every client and the practice’s work, and assign clients.')).toBeTruthy()
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('jane.smith')
    await user.type(screen.getByLabelText('Password'), 'a long password here')
    await user.type(screen.getByLabelText('Password again'), 'a long password here')
    await act(async () => {
      await user.click(screen.getByRole('button', { name: 'Create my account' }))
    })
    await waitFor(() =>
      expect(callsTo(bridge, 'auth.acceptInvite')).toEqual([{ code: 'ABCD-EFGH-JKMN', name: 'Jane Smith', username: 'jane.smith', password: 'a long password here' }])
    )
  })
})

describe('the sign-in screen while the practice’s data is closed', () => {
  it('shows no line while the data is open, as today', () => {
    installBridge({})
    renderWithApp(<SignInScreen status={signedOut} />)
    expect(screen.queryByTestId('sign-in-practice-data')).toBeNull()
    expect(screen.queryByText(/closed on this PC|automatic backup/)).toBeNull()
  })

  it('says the data is closed and when the last automatic backup was made, as information', () => {
    const bridge = installBridge({})
    renderWithApp(<SignInScreen status={closed({ automaticBackup: 'on', lastAutomaticBackupAt: '2026-11-14T12:30:00.000Z' })} />)
    const line = screen.getByTestId('sign-in-practice-data')
    expect(line.getAttribute('role')).toBe('note')
    expect(line.textContent).toBe('The practice’s data is closed on this PC. It opens when someone signs in. Last automatic backup: 14 Nov 2026, 12:30.')
    expect(line.className).not.toMatch(/warning/)
    expect(line.querySelector('svg')?.getAttribute('class')).toMatch(/text-info/)
    expect(line.textContent).not.toMatch(/lock/i)
    // The line is worded from what it is given: nothing is asked of the main process for it.
    expect(bridge.calls.filter((c) => c.channel.startsWith('backup.') || c.channel === 'auth.status')).toEqual([])
    // The rest of the card is today's.
    expect(screen.getByRole('heading', { level: 1, name: 'Alder & Birch LLP' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Forgotten your password?' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'I have an invitation code' })).toBeTruthy()
  })

  it('leaves the backup out while automatic backups are off, and before the first one', () => {
    installBridge({})
    const view = renderWithApp(<SignInScreen status={closed({ automaticBackup: 'off', lastAutomaticBackupAt: '2026-11-14T12:30:00.000Z' })} />)
    expect(screen.getByTestId('sign-in-practice-data').textContent).toBe('The practice’s data is closed on this PC. It opens when someone signs in.')
    view.unmount()
    renderWithApp(<SignInScreen status={closed({ automaticBackup: 'on', lastAutomaticBackupAt: null })} />)
    const line = screen.getByTestId('sign-in-practice-data')
    expect(line.textContent).toBe('The practice’s data is closed on this PC. It opens when someone signs in.')
    expect(line.className).not.toMatch(/warning/)
  })

  it('warns when the automatic backup is over a day late', () => {
    installBridge({})
    const view = renderWithApp(<SignInScreen status={closed({ automaticBackup: 'overdue', lastAutomaticBackupAt: '2026-11-12T12:30:00.000Z' })} />)
    const line = screen.getByTestId('sign-in-practice-data')
    expect(line.textContent).toBe('The automatic backup is overdue: the last one was made on 12 Nov 2026. Sign in and look at Settings → Backups.')
    expect(line.className).toMatch(/bg-warning-soft/)
    expect(line.querySelector('svg')?.getAttribute('class')).toMatch(/text-warning/)
    view.unmount()
    renderWithApp(<SignInScreen status={closed({ automaticBackup: 'overdue', lastAutomaticBackupAt: null })} />)
    expect(screen.getByTestId('sign-in-practice-data').textContent).toBe('The automatic backup is overdue: none has been made yet. Sign in and look at Settings → Backups.')
  })

  it('keeps the line under the form, after any note about the last sign-out', () => {
    installBridge({})
    setSignOutNotice({ kind: 'idle', minutes: 30 })
    renderWithApp(<SignInScreen status={closed({ automaticBackup: 'on', lastAutomaticBackupAt: '2026-11-14T12:30:00.000Z' })} />)
    const notice = screen.getByText('You were signed out after 30 minutes without use. Sign in to carry on.')
    const form = screen.getByRole('button', { name: 'Sign in' }).closest('form') as HTMLFormElement
    const line = screen.getByTestId('sign-in-practice-data')
    expect(notice.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(form.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(form.contains(line)).toBe(false)
  })
})
