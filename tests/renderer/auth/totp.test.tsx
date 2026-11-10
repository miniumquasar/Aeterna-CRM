// @vitest-environment jsdom
/**
 * The optional second factor on screen (OD-33 (b); C13.5d): the sign-in
 * screen asks for the code only when the person's second factor is on (the
 * password alone signs in otherwise), sends it with the password, and shows
 * a wrong code under its box and a lock as a notice; choosing a password in
 * place of a temporary one asks for the code only when it is on; and
 * Settings → Your sign-in's setup turns it on with a first code and off
 * after asking. Made-up people only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus, SecondFactorStatus } from '@shared/contracts/auth'
import { ConfirmHost } from '@renderer/components/ui'
import { NewPasswordForm } from '@renderer/screens/auth/NewPasswordForm'
import { SignInScreen } from '@renderer/screens/auth/SignInScreen'
import { TotpSetupView } from '@renderer/screens/security/TotpSetupView'
import { useTotpSetup } from '@renderer/screens/security/useTotpSetup'
import { setSignOutNotice } from '@renderer/stores/session'
import { callsTo, installBridge, ok, refuse, renderWithApp } from './kit'

const signedOut: AuthStatus = { setupNeeded: false, setupComplete: true, signedIn: false, actor: null, firmName: 'Alder & Birch LLP' }
const signedIn: AuthStatus = { ...signedOut, signedIn: true, actor: { id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff' } }

afterEach(() => {
  cleanup()
  delete window.aeterna
  setSignOutNotice(null)
  window.localStorage.clear()
})

async function typePassword(): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Username'), 'sam.staff')
  await user.type(screen.getByLabelText('Password'), 'my own password')
  await user.click(screen.getByRole('button', { name: 'Sign in' }))
  return user
}

describe('signing in with the second factor', () => {
  it('signs a person with it off in with their password alone, never showing the code step', async () => {
    const bridge = installBridge({ 'auth.signIn': () => ok(signedIn), 'auth.status': () => ok(signedIn) })
    renderWithApp(<SignInScreen status={signedOut} />)
    await typePassword()
    await waitFor(() => expect(window.localStorage.getItem('aeterna.lastUsername')).toBe('sam.staff'))
    expect(callsTo(bridge, 'auth.signIn')).toEqual([{ username: 'sam.staff', password: 'my own password' }])
    expect(screen.queryByRole('heading', { name: 'Enter your code' })).toBeNull()
    expect(screen.queryByLabelText('Code')).toBeNull()
  })

  it('asks a person with it on for the code, and sends it with the password', async () => {
    const bridge = installBridge({
      'auth.signIn': (req) => ok((req as { code?: string }).code ? signedIn : { ...signedOut, secondFactor: { username: 'sam.staff', name: 'Sam Staff' } }),
      'auth.status': () => ok(signedOut)
    })
    renderWithApp(<SignInScreen status={signedOut} />)
    const user = await typePassword()
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy()
    expect(screen.getByText('Sam Staff')).toBeTruthy()
    expect(screen.queryByLabelText('Password')).toBeNull()

    // Not six digits: asked again, nothing sent.
    await user.type(screen.getByLabelText('Code'), '12a')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByText('Enter the 6-digit code your authenticator app shows.')).toBeTruthy()
    expect(callsTo(bridge, 'auth.signIn')).toHaveLength(1)

    await user.clear(screen.getByLabelText('Code'))
    await user.type(screen.getByLabelText('Code'), '123 456')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() => expect(callsTo(bridge, 'auth.signIn')).toEqual([
      { username: 'sam.staff', password: 'my own password' },
      { username: 'sam.staff', password: 'my own password', code: '123456' }
    ]))
    await waitFor(() => expect(window.localStorage.getItem('aeterna.lastUsername')).toBe('sam.staff'))
  })

  it('shows a wrong code under its box, and a lock as a notice that stops trying', async () => {
    let tries = 0
    installBridge({
      'auth.signIn': (req) => {
        if (!(req as { code?: string }).code) return ok({ ...signedOut, secondFactor: { username: 'sam.staff', name: 'Sam Staff' } })
        tries++
        return tries === 1
          ? refuse('invalid', 'That code doesn’t match. Check this PC’s clock is right, then try the code your app shows now.', 'code')
          : refuse('locked', 'That code doesn’t match. That was the fifth wrong try in a row, so the account is now locked. Ask a partner to unlock it in Settings → People.')
      },
      'auth.status': () => ok(signedOut)
    })
    renderWithApp(<SignInScreen status={signedOut} />)
    const user = await typePassword()
    await screen.findByRole('heading', { name: 'Enter your code' })
    await user.type(screen.getByLabelText('Code'), '111111')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(await screen.findByText(/That code doesn’t match\. Check this PC’s clock/)).toBeTruthy()
    expect((screen.getByLabelText('Code') as HTMLInputElement).value).toBe('')

    await user.type(screen.getByLabelText('Code'), '222222')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    const notice = await screen.findByRole('alert')
    expect(notice.textContent).toMatch(/the account is now locked/)
    expect((screen.getByLabelText('Code') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('goes back to the sign-in page from the code step', async () => {
    installBridge({ 'auth.signIn': () => ok({ ...signedOut, secondFactor: { username: 'sam.staff', name: 'Sam Staff' } }), 'auth.status': () => ok(signedOut) })
    renderWithApp(<SignInScreen status={signedOut} />)
    const user = await typePassword()
    await screen.findByRole('heading', { name: 'Enter your code' })
    await user.click(screen.getByRole('button', { name: 'Back to the sign-in page' }))
    expect(screen.getByLabelText('Password')).toBeTruthy()
    expect(screen.queryByLabelText('Code')).toBeNull()
  })
})

describe('choosing a password in place of a temporary one', () => {
  const fill = async (): Promise<ReturnType<typeof userEvent.setup>> => {
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('New password'), 'my own new password')
    await user.type(screen.getByLabelText('New password again'), 'my own new password')
    return user
  }

  it('asks for no code when the second factor is off', async () => {
    const bridge = installBridge({ 'auth.completePasswordChange': () => ok(signedIn), 'auth.status': () => ok(signedIn) })
    renderWithApp(<NewPasswordForm person={{ username: 'sam.staff', name: 'Sam Staff', secondFactor: false }} currentPassword="temporary pass 1" onBack={() => undefined} />)
    expect(screen.queryByLabelText('Code from your authenticator app')).toBeNull()
    const user = await fill()
    await user.click(screen.getByRole('button', { name: 'Save my password' }))
    await waitFor(() =>
      expect(callsTo(bridge, 'auth.completePasswordChange')).toEqual([{ username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword: 'my own new password' }])
    )
  })

  it('asks for the code when it is on, sends it, and shows a wrong one under its box', async () => {
    let tries = 0
    const bridge = installBridge({
      'auth.completePasswordChange': () => (++tries === 1 ? refuse('invalid', 'That code doesn’t match. Check this PC’s clock is right, then try the code your app shows now.', 'code') : ok(signedIn)),
      'auth.status': () => ok(signedIn)
    })
    renderWithApp(<NewPasswordForm person={{ username: 'sam.staff', name: 'Sam Staff', secondFactor: true }} currentPassword="temporary pass 1" onBack={() => undefined} />)
    const user = await fill()
    await user.click(screen.getByRole('button', { name: 'Save my password' }))
    expect(screen.getByText('Enter the 6-digit code your authenticator app shows.')).toBeTruthy()
    expect(callsTo(bridge, 'auth.completePasswordChange')).toEqual([])

    await user.type(screen.getByLabelText('Code from your authenticator app'), '654321')
    await user.click(screen.getByRole('button', { name: 'Save my password' }))
    expect(await screen.findByText(/That code doesn’t match/)).toBeTruthy()
    await user.type(screen.getByLabelText('Code from your authenticator app'), '654 322')
    await user.click(screen.getByRole('button', { name: 'Save my password' }))
    await waitFor(() =>
      expect(callsTo(bridge, 'auth.completePasswordChange')).toEqual([
        { username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword: 'my own new password', code: '654321' },
        { username: 'sam.staff', currentPassword: 'temporary pass 1', newPassword: 'my own new password', code: '654322' }
      ])
    )
  })
})

describe('setting up the second factor in Settings → Your sign-in', () => {
  function Setup(): JSX.Element {
    return <TotpSetupView {...useTotpSetup()} />
  }

  const off: SecondFactorStatus = { on: false, settingUp: false, turnedOnAt: null }
  const settingUp: SecondFactorStatus = { on: false, settingUp: true, turnedOnAt: null }
  const on: SecondFactorStatus = { on: true, settingUp: false, turnedOnAt: '2026-10-20T09:00:00.000Z' }

  it('turns it on: the key shown once, then the first code from the app', async () => {
    let status = off
    const bridge = installBridge({
      'account.secondFactor': () => ok(status),
      'account.beginSecondFactor': () => {
        status = settingUp
        return ok({ secret: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', otpauthUri: 'otpauth://totp/AETERNA%20CRM%3Asam.staff?secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', status })
      },
      'account.confirmSecondFactor': (req) => {
        if ((req as { code: string }).code !== '246810') return refuse('invalid', 'That code doesn’t match. Check the app shows AETERNA CRM, and that this PC’s clock is right, then try the next code.', 'code')
        status = on
        return ok(status)
      },
      'account.get': () => ok({})
    })
    renderWithApp(<Setup />)
    const section = await screen.findByTestId('totp-setup')
    await waitFor(() => expect(within(section).getByText('Off')).toBeTruthy())
    expect(screen.queryByLabelText('Code from the app')).toBeNull()

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Set up a second factor' }))
    expect((await screen.findByTestId('totp-secret')).textContent).toBe('ABCD EFGH IJKL MNOP QRST UVWX YZ23 4567')

    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(screen.getByText('Enter the 6-digit code your authenticator app shows.')).toBeTruthy()
    expect(callsTo(bridge, 'account.confirmSecondFactor')).toEqual([])
    await user.type(screen.getByLabelText('Code from the app'), '135791')
    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    expect(await screen.findByText(/Check the app shows AETERNA CRM/)).toBeTruthy()
    await user.type(screen.getByLabelText('Code from the app'), '246 810')
    await user.click(screen.getByRole('button', { name: 'Turn on' }))
    await waitFor(() => expect(within(section).getByText('On')).toBeTruthy())
    expect(callsTo(bridge, 'account.confirmSecondFactor')).toEqual([{ code: '135791' }, { code: '246810' }])
    expect(screen.queryByTestId('totp-secret')).toBeNull()
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy()
  })

  it('asks before turning it off, and does nothing when the person keeps it', async () => {
    let status = on
    const bridge = installBridge({
      'account.secondFactor': () => ok(status),
      'account.turnOffSecondFactor': () => {
        status = off
        return ok(status)
      },
      'account.get': () => ok({})
    })
    renderWithApp(
      <>
        <Setup />
        <ConfirmHost />
      </>
    )
    const section = await screen.findByTestId('totp-setup')
    await waitFor(() => expect(within(section).getByText('On')).toBeTruthy())
    const user = userEvent.setup()

    await user.click(within(section).getByRole('button', { name: 'Turn off' }))
    let dialog = await screen.findByRole('alertdialog', { name: 'Turn off your second factor?' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'account.turnOffSecondFactor')).toEqual([])

    await user.click(within(section).getByRole('button', { name: 'Turn off' }))
    dialog = await screen.findByRole('alertdialog', { name: 'Turn off your second factor?' })
    await user.click(within(dialog).getByRole('button', { name: 'Turn off' }))
    await waitFor(() => expect(within(section).getByText('Off')).toBeTruthy())
    expect(callsTo(bridge, 'account.turnOffSecondFactor')).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Set up a second factor' })).toBeTruthy()
  })
})
