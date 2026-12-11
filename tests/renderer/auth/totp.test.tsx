// @vitest-environment jsdom
/**
 * The optional second factor on screen (OD-33 (b); C13.5d): the sign-in
 * screen asks for the code only when the person's second factor is on (the
 * password alone signs in otherwise), sends it with the password, and shows
 * a wrong code under its box and a lock as a notice; choosing a password in
 * place of a temporary one asks for the code only when it is on; and
 * Settings → Your sign-in's setup turns it on with a first code and off
 * after asking; and a partner turns off someone else's in Settings → People,
 * after asking and with their own password confirmed (P8.95j). Made-up
 * people only.
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { AuthStatus, PeopleOverview, Person, SecondFactorStatus } from '@shared/contracts/auth'
import { ReauthHost } from '@renderer/components/session/ReauthDialog'
import { ConfirmHost } from '@renderer/components/layout/ConfirmHost'
import { toast } from '@renderer/stores/toast'
import { NewPasswordForm } from '@renderer/screens/auth/NewPasswordForm'
import { SignInScreen } from '@renderer/screens/auth/SignInScreen'
import { TotpSetupView } from '@renderer/screens/security/TotpSetupView'
import PeopleSection from '@renderer/screens/settings/PeopleSection'
import { SETUP_LINK_CLEAR_SECONDS, useTotpSetup } from '@renderer/screens/security/useTotpSetup'
import { CLIPBOARD_CLEAR_SECONDS } from '@shared/domain/reference-types'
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

  describe('copying the setup link (P9.76g)', () => {
    const LINK = 'otpauth://totp/AETERNA%20CRM%3Asam.staff?secret=ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

    afterEach(() => {
      // The spy on the fake setTimeout goes first, so the real one is what is left for the next test.
      vi.restoreAllMocks()
      vi.useRealTimers()
      delete document.documentElement.dataset.platform
    })

    /** Sets up a second factor on `platform` and copies its link: what was written, what was toasted, and the timers set. */
    interface Copied {
      write: MockInstance<Clipboard['writeText']>
      success: MockInstance<typeof toast.success>
      timers: MockInstance<typeof window.setTimeout>
      user: ReturnType<typeof userEvent.setup>
    }

    async function copyOn(platform: 'darwin' | 'win32'): Promise<Copied> {
      document.documentElement.dataset.platform = platform
      let status = off
      installBridge({
        'account.secondFactor': () => ok(status),
        'account.beginSecondFactor': () => {
          status = settingUp
          return ok({ secret: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', otpauthUri: LINK, status })
        },
        'account.get': () => ok({})
      })
      renderWithApp(<Setup />)
      await screen.findByTestId('totp-setup')
      vi.useFakeTimers({ shouldAdvanceTime: true })
      // user-event installs its own clipboard, which the test reads back.
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime.bind(vi) })
      const write = vi.spyOn(navigator.clipboard, 'writeText')
      const success = vi.spyOn(toast, 'success')
      await user.click(await screen.findByRole('button', { name: 'Set up a second factor' }))
      await screen.findByTestId('totp-secret')
      const timers = vi.spyOn(window, 'setTimeout')
      await user.click(screen.getByRole('button', { name: 'Copy setup link' }))
      await waitFor(() => expect(success).toHaveBeenCalled())
      return { write, success, timers, user }
    }

    const clearTimers = (timers: Copied['timers']): unknown[][] => timers.mock.calls.filter((call) => call[1] === 30_000)

    it('waits the vault’s clipboard time, 30 seconds, kept in the hook’s own constant out of the entry chunk', () => {
      expect(SETUP_LINK_CLEAR_SECONDS).toBe(CLIPBOARD_CLEAR_SECONDS)
      expect(SETUP_LINK_CLEAR_SECONDS).toBe(30)
    })

    it('on a Mac clears the clipboard 30 seconds after the copy, whatever it holds, and says so', async () => {
      const { write, success, timers } = await copyOn('darwin')
      expect(write.mock.calls).toEqual([[LINK]])
      expect(await navigator.clipboard.readText()).toBe(LINK)
      expect(success.mock.calls).toEqual([['Setup link copied', { description: 'The clipboard is cleared in 30 seconds.' }]])
      expect(clearTimers(timers)).toHaveLength(1)

      await act(async () => {
        vi.advanceTimersByTime(29_000)
      })
      expect(await navigator.clipboard.readText()).toBe(LINK)
      // Unconditional: the page can't read the clipboard in the app, so it doesn't compare first.
      await navigator.clipboard.writeText('something else copied since')
      await act(async () => {
        vi.advanceTimersByTime(1_000)
      })
      // user-event's clipboard can't be read back once it is empty, so the clear is read off the write.
      await waitFor(() => expect(write.mock.calls.at(-1)).toEqual(['']))
    })

    it('on a Mac a second copy starts the 30 seconds again, with one clear', async () => {
      const { write, timers, user } = await copyOn('darwin')
      await act(async () => {
        vi.advanceTimersByTime(20_000)
      })
      await user.click(screen.getByRole('button', { name: 'Copy setup link' }))
      await waitFor(() => expect(clearTimers(timers)).toHaveLength(2))
      await act(async () => {
        vi.advanceTimersByTime(20_000)
      })
      expect(await navigator.clipboard.readText()).toBe(LINK)
      await act(async () => {
        vi.advanceTimersByTime(10_000)
      })
      await waitFor(() => expect(write.mock.calls.at(-1)).toEqual(['']))
      expect(write.mock.calls.filter((call) => call[0] === '')).toHaveLength(1)
    })

    it('Windows proof: off a Mac the copy and its toast are as today, and no timer is set', async () => {
      const { write, success, timers } = await copyOn('win32')
      expect(write.mock.calls).toEqual([[LINK]])
      expect(success.mock.calls).toStrictEqual([['Setup link copied']])
      expect(clearTimers(timers)).toEqual([])
      await act(async () => {
        vi.advanceTimersByTime(60_000)
      })
      expect(await navigator.clipboard.readText()).toBe(LINK)
      expect(write.mock.calls).toEqual([[LINK]])
    })
  })
})

describe('a partner turning off someone’s second factor in Settings → People', () => {
  const person = (over: Partial<Person>): Person => ({
    id: 1,
    username: 'pat.partner',
    name: 'Pat Partner',
    email: null,
    role: 'partner',
    active: true,
    locked: false,
    lockedAt: null,
    selfUnlocksAt: null,
    mustChangePassword: false,
    failedSignIns: 0,
    lastSignInAt: '2026-10-20T08:00:00.000Z',
    createdAt: '2026-01-01T09:00:00.000Z',
    signedIn: true,
    clients: { assigned: 0, responsible: 3 },
    secondFactor: 'off',
    isYou: true,
    ...over
  })
  const overview = (pat: Person['secondFactor'], sam: Person['secondFactor']): PeopleOverview => ({
    people: [person({ secondFactor: pat }), person({ id: 3, username: 'sam.staff', name: 'Sam Staff', role: 'staff', isYou: false, signedIn: false, secondFactor: sam })],
    invites: [],
    idle: { practiceMinutes: 30 },
    lockAfter: 5
  })
  const reauthRefusal = (): unknown => refuse('forbidden', 'For your security, enter your password again to do that.', 'reauth')
  const status = (): unknown => ok({ ...signedIn, actor: { id: 1, username: 'pat.partner', name: 'Pat Partner', role: 'partner' } })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const renderPeople = (): void => {
    renderWithApp(
      <>
        <PeopleSection />
        <ConfirmHost />
        <ReauthHost />
      </>
    )
  }

  const openPerson = async (name: string): Promise<{ user: ReturnType<typeof userEvent.setup>; dialog: HTMLElement }> => {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('row', { name: `Open ${name}` }))
    return { user, dialog: await screen.findByRole('dialog', { name }) }
  }

  it('turns it off after asking and confirming the partner’s password, and the dialog then reads off', async () => {
    let sam: Person['secondFactor'] = 'on'
    let confirmed = false
    const bridge = installBridge({
      'people.list': () => ok(overview('off', sam)),
      'auth.status': status,
      'auth.reauth': (req) => {
        if ((req as { password: string }).password !== 'my own password') return refuse('invalid', 'That password isn’t right. Check it and try again.', 'password')
        confirmed = true
        return ok({ until: '2026-10-20T09:05:00.000Z' })
      },
      'people.turnOffSecondFactor': () => {
        if (!confirmed) return reauthRefusal()
        sam = 'off'
        return ok(overview('off', sam))
      }
    })
    const success = vi.spyOn(toast, 'success')
    renderPeople()
    const { user, dialog } = await openPerson('Sam Staff')
    expect(within(dialog).getByTestId('person-second-factor').textContent).toMatch(/On: signing in asks for a code from their authenticator app\./)

    // Kept: nothing is sent.
    await user.click(within(dialog).getByRole('button', { name: 'Turn off second factor' }))
    let ask = await screen.findByRole('alertdialog', { name: 'Turn off Sam Staff’s second factor?' })
    expect(ask.textContent).toMatch(/They sign in with their password alone until they set it up again\./)
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'people.turnOffSecondFactor')).toEqual([])

    await user.click(within(dialog).getByRole('button', { name: 'Turn off second factor' }))
    ask = await screen.findByRole('alertdialog', { name: 'Turn off Sam Staff’s second factor?' })
    await user.click(within(ask).getByRole('button', { name: 'Turn off second factor' }))
    const reauth = await screen.findByRole('dialog', { name: 'Enter your password again' })
    expect(reauth.textContent).toMatch(/To turn off Sam Staff’s second factor, confirm it’s you\./)
    await user.type(within(reauth).getByLabelText('Your password'), 'my own password')
    await user.click(within(reauth).getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(success).toHaveBeenCalledWith('Sam Staff’s second factor is off'))
    await waitFor(() => expect(screen.queryByTestId('person-second-factor')).toBeNull())
    expect(within(screen.getByRole('dialog', { name: 'Sam Staff' })).queryByRole('button', { name: 'Turn off second factor' })).toBeNull()
    expect(callsTo(bridge, 'people.turnOffSecondFactor')).toEqual([{ id: 3 }, { id: 3 }])
    expect(callsTo(bridge, 'auth.reauth')).toEqual([{ password: 'my own password' }])
  })

  it('offers it while someone is setting it up, but not when it is off, and never on your own row', async () => {
    let sam: Person['secondFactor'] = 'setting_up'
    installBridge({ 'people.list': () => ok(overview('on', sam)), 'auth.status': status })
    renderPeople()
    let { user, dialog } = await openPerson('Sam Staff')
    expect(within(dialog).getByTestId('person-second-factor').textContent).toMatch(/Being set up/)
    expect(within(dialog).getByRole('button', { name: 'Turn off second factor' })).toBeTruthy()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // Your own (on) is in Settings → Your sign-in, not here.
    ;({ user, dialog } = await openPerson('Pat Partner'))
    expect(within(dialog).getByText(/This is you/)).toBeTruthy()
    expect(within(dialog).queryByTestId('person-second-factor')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Turn off second factor' })).toBeNull()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    cleanup()
    sam = 'off'
    renderPeople()
    ;({ dialog } = await openPerson('Sam Staff'))
    expect(within(dialog).queryByTestId('person-second-factor')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Turn off second factor' })).toBeNull()
  })

  it('changes nothing when the partner’s password is refused', async () => {
    const bridge = installBridge({
      'people.list': () => ok(overview('off', 'on')),
      'auth.status': status,
      'auth.reauth': () => refuse('invalid', 'That password isn’t right. Check it and try again.', 'password'),
      'people.turnOffSecondFactor': reauthRefusal
    })
    const success = vi.spyOn(toast, 'success')
    const error = vi.spyOn(toast, 'error')
    renderPeople()
    const { user, dialog } = await openPerson('Sam Staff')
    await user.click(within(dialog).getByRole('button', { name: 'Turn off second factor' }))
    const ask = await screen.findByRole('alertdialog', { name: 'Turn off Sam Staff’s second factor?' })
    await user.click(within(ask).getByRole('button', { name: 'Turn off second factor' }))
    const reauth = await screen.findByRole('dialog', { name: 'Enter your password again' })
    await user.type(within(reauth).getByLabelText('Your password'), 'not my password')
    await user.click(within(reauth).getByRole('button', { name: 'Confirm' }))
    expect(await within(reauth).findByText('That password isn’t right. Check it and try again.')).toBeTruthy()
    await user.click(within(reauth).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Enter your password again' })).toBeNull())

    expect(callsTo(bridge, 'people.turnOffSecondFactor')).toEqual([{ id: 3 }])
    expect(within(screen.getByRole('dialog', { name: 'Sam Staff' })).getByTestId('person-second-factor').textContent).toMatch(/On:/)
    expect(success).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })
})
