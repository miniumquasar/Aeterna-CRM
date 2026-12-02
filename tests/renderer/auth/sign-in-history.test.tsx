// @vitest-environment jsdom
/**
 * A wrong authenticator code in the two sign-in histories (OD-75 (b)):
 * Settings → Your sign-in takes the label from the auth contract's
 * `signInFailureLabel`, so an event stored as `wrong_password` whose detail
 * names the authenticator code reads "Wrong authenticator code" and a wrong
 * password reads as before; the Security screen's history shows the sentence
 * the main process built from the same function, unchanged. Made-up people
 * only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, within } from '@testing-library/react'
import type { Account, SecondFactorStatus, SignInEvent } from '@shared/contracts/auth'
import { signInFailureLabel, signInFailureNote } from '@shared/domain/auth'
import type { SignInHistory as SignInHistoryData, SignInHistoryEvent } from '@shared/contracts/analytics'
import { SignInHistory } from '@renderer/screens/security/SignInHistory'
import AccountSection from '@renderer/screens/settings/AccountSection'
import { installBridge, ok, renderWithApp } from './kit'

afterEach(() => {
  cleanup()
  delete window.aeterna
})

const at = '2026-11-10T09:00:00.000Z'
const stored: SignInEvent[] = [
  { id: 4, at, username: 'sam.staff', outcome: 'wrong_password', detail: 'Wrong authenticator code; locked after 5 wrong tries in a row' },
  { id: 3, at, username: 'sam.staff', outcome: 'wrong_password', detail: 'Wrong authenticator code' },
  { id: 2, at, username: 'sam.staff', outcome: 'wrong_password', detail: null },
  { id: 1, at, username: 'sam.staff', outcome: 'success', detail: 'With an authenticator code' }
]

describe('Your recent sign-ins', () => {
  it('labels a wrong authenticator code as itself and a wrong password as before', async () => {
    const account: Account = {
      id: 3,
      username: 'sam.staff',
      name: 'Sam Staff',
      email: null,
      role: 'staff',
      createdAt: at,
      lastSignInAt: at,
      passwordChangedAt: null,
      idle: { practiceMinutes: 15, ownMinutes: null, effectiveMinutes: 15 },
      recentSignIns: stored
    }
    const off: SecondFactorStatus = { on: false, settingUp: false, turnedOnAt: null }
    installBridge({ 'account.get': () => ok(account), 'account.secondFactor': () => ok(off) })
    renderWithApp(<AccountSection />)
    const list = within(await screen.findByRole('region', { name: 'Your recent sign-ins' })).getByRole('list')
    const rows = within(list).getAllByRole('listitem').map((li) => Array.from(li.querySelectorAll('p')).map((p) => p.textContent))
    expect(rows).toEqual([['Wrong authenticator code', 'locked after 5 wrong tries in a row'], ['Wrong authenticator code'], ['Wrong password'], ['Signed in', 'With an authenticator code']])
  })
})

describe('the Security screen’s sign-in history', () => {
  it('shows the sentence built from the same label, deciding nothing itself', async () => {
    const sentence = (e: SignInEvent): string => {
      const note = signInFailureNote(e.outcome, e.detail)
      return `${signInFailureLabel(e.outcome, e.detail)}${note ? `: ${note}` : ''}`
    }
    const row = (e: SignInEvent): SignInHistoryEvent => ({ id: `event:${e.id}`, at: e.at, kind: 'wrong_password', failed: true, person: { id: 3, name: 'Sam Staff' }, attempted: null, role: 'staff', text: sentence(e) })
    const data: SignInHistoryData = { events: [row(stored[1]!), row(stored[2]!)], people: [{ id: 3, name: 'Sam Staff' }], truncated: false }
    installBridge({ 'security.signIns': () => ok(data) })
    renderWithApp(<SignInHistory manager={false} />)
    const card = await screen.findByTestId('security-sign-ins')
    expect(await within(card).findByText('Wrong authenticator code')).toBeTruthy()
    expect(within(card).getByText('Wrong password')).toBeTruthy()
    expect(within(card).queryByText(/Wrong password.*authenticator|authenticator.*Wrong password/)).toBeNull()
  })
})
