// @vitest-environment jsdom
/**
 * P9.73s (M-187): *Remove AETERNA from this Mac*. A partner on a Mac sees
 * what is deleted, what stays and what only they can remove; the dialog
 * asks for the password and a typed REMOVE, then calls `auth.reauth` and
 * `system.removeThisMac`, and shows main's answer, or its refusal. Anyone
 * but a partner, and every partner off a Mac, gets `hidden`, and nothing is
 * called. Made-up data only, with a fake main process.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RemoveMacBlockView } from '@renderer/screens/settings/RemoveMacBlockView'
import { useRemoveMac } from '@renderer/screens/settings/useRemoveMac'
import { callsTo, installBridge, ok, PARTNER, refuse, renderWithApp, type Answer, type FakeBridge } from '../clients/kit'

type Platform = 'darwin' | 'win32' | 'linux' | undefined

function setPlatform(platform: Platform): void {
  if (platform) document.documentElement.dataset.platform = platform
  else delete document.documentElement.dataset.platform
}

const MANAGER = { id: 2, username: 'max.manager', name: 'Max Manager', role: 'manager' as const }
const ANSWER = { removing: ['/Users/test/Library/Application Support/AETERNA CRM'], kept: ['/Volumes/Backup/AETERNA backups'], leftForYou: ['The app itself: drag AETERNA CRM from Applications to the Bin.'] }

function bridge(over: Record<string, Answer> = {}, actor: typeof PARTNER | typeof MANAGER = PARTNER, readOnly = false): FakeBridge {
  return installBridge({
    'auth.status': () => ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor, firmName: 'Alder & Birch LLP' }),
    'licence.status': () => ok({ readOnly, state: readOnly ? 'expired' : 'trial', holder: null }),
    'auth.reauth': () => ok({ until: '2099-01-01T00:00:00.000Z' }),
    'system.removeThisMac': () => ok(ANSWER),
    ...over
  })
}

function Harness(): JSX.Element {
  const remove = useRemoveMac()
  return remove.state === 'hidden' ? <p data-testid="remove-mac-hidden" /> : <RemoveMacBlockView {...remove} />
}

const renderBlock = (): ReturnType<typeof renderWithApp> => renderWithApp(<Harness />)
const confirm = (): HTMLButtonElement => screen.getByTestId('remove-mac-confirm') as HTMLButtonElement

async function openDialog(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await waitFor(() => expect(screen.getByTestId('remove-mac-block')).toBeTruthy())
  await waitFor(() => expect((screen.getByTestId('remove-mac-open') as HTMLButtonElement).disabled).toBe(false))
  await user.click(screen.getByTestId('remove-mac-open'))
  await waitFor(() => expect(screen.getByTestId('remove-mac-confirm')).toBeTruthy())
}

afterEach(() => {
  cleanup()
  setPlatform(undefined)
})

describe('Remove AETERNA from this Mac: the block (P9.73s)', () => {
  it('lists what is deleted, what stays and what only the partner can remove', async () => {
    setPlatform('darwin')
    bridge()
    renderBlock()
    await waitFor(() => expect(screen.getByTestId('remove-mac-block')).toBeTruthy())
    expect(screen.getByTestId('remove-mac-removed').textContent).toContain('data folder')
    expect(screen.getByTestId('remove-mac-kept').textContent).toContain('backup')
    const left = screen.getByTestId('remove-mac-left').textContent ?? ''
    expect(left).toContain('Applications')
    expect(left).toContain('AETERNA CRM Safe Storage')
  })

  it('asks for the password and REMOVE, then confirms the password and removes, showing main’s answer', async () => {
    setPlatform('darwin')
    const user = userEvent.setup()
    const b = bridge()
    renderBlock()
    await openDialog(user)
    expect(confirm().disabled).toBe(true)
    await user.type(screen.getByTestId('remove-mac-password'), 'correct horse')
    expect(confirm().disabled).toBe(true)
    // Only REMOVE exactly will do.
    await user.type(screen.getByTestId('remove-mac-word'), 'remove')
    expect(confirm().disabled).toBe(true)
    expect(callsTo(b, 'system.removeThisMac')).toEqual([])
    await user.clear(screen.getByTestId('remove-mac-word'))
    await user.type(screen.getByTestId('remove-mac-word'), 'REMOVE')
    expect(confirm().disabled).toBe(false)
    await user.click(confirm())
    await waitFor(() => expect(screen.getByTestId('remove-mac-result')).toBeTruthy())
    expect(callsTo(b, 'auth.reauth')).toEqual([{ password: 'correct horse' }])
    expect(callsTo(b, 'system.removeThisMac')).toHaveLength(1)
    const order = b.calls.map((c) => c.channel).filter((c) => c === 'auth.reauth' || c === 'system.removeThisMac')
    expect(order).toEqual(['auth.reauth', 'system.removeThisMac'])
    expect(screen.getByTestId('remove-mac-result-removing').textContent).toContain(ANSWER.removing[0])
    expect(screen.getByTestId('remove-mac-result-kept').textContent).toContain(ANSWER.kept[0])
    expect(screen.getByTestId('remove-mac-result-left').textContent).toContain('Applications')
  })

  it('shows main’s refusal and removes nothing when the password is wrong', async () => {
    setPlatform('darwin')
    const user = userEvent.setup()
    const b = bridge({ 'auth.reauth': () => refuse('invalid', 'That password isn’t right.', 'password') })
    renderBlock()
    await openDialog(user)
    await user.type(screen.getByTestId('remove-mac-password'), 'wrong')
    await user.type(screen.getByTestId('remove-mac-word'), 'REMOVE')
    await user.click(confirm())
    await waitFor(() => expect(screen.getByTestId('remove-mac-error').textContent).toContain('That password isn’t right.'))
    expect(callsTo(b, 'system.removeThisMac')).toEqual([])
  })

  it('shows main’s refusal when no backup from the last hour is recorded', async () => {
    setPlatform('darwin')
    const user = userEvent.setup()
    bridge({ 'system.removeThisMac': () => refuse('conflict', 'Make a backup first.') })
    renderBlock()
    await openDialog(user)
    await user.type(screen.getByTestId('remove-mac-password'), 'correct horse')
    await user.type(screen.getByTestId('remove-mac-word'), 'REMOVE')
    await user.click(confirm())
    await waitFor(() => expect(screen.getByTestId('remove-mac-error').textContent).toContain('Make a backup first.'))
    expect(screen.queryByTestId('remove-mac-result')).toBeNull()
  })

  it('keeps the button off while AETERNA CRM is read-only', async () => {
    setPlatform('darwin')
    bridge({}, PARTNER, true)
    renderBlock()
    await waitFor(() => expect((screen.getByTestId('remove-mac-open') as HTMLButtonElement).disabled).toBe(true))
  })

  it('is hidden from a manager on a Mac', async () => {
    setPlatform('darwin')
    const b = bridge({}, MANAGER)
    renderBlock()
    await waitFor(() => expect(callsTo(b, 'auth.status')).not.toHaveLength(0))
    await Promise.resolve()
    expect(screen.getByTestId('remove-mac-hidden')).toBeTruthy()
    expect(screen.queryByTestId('remove-mac-block')).toBeNull()
  })

  it.each<Platform>(['win32', 'linux', undefined])('the hook returns hidden for a partner with data-platform %s', async (platform) => {
    setPlatform(platform)
    const b = bridge()
    renderBlock()
    await waitFor(() => expect(callsTo(b, 'auth.status')).not.toHaveLength(0))
    await Promise.resolve()
    expect(screen.getByTestId('remove-mac-hidden')).toBeTruthy()
    expect(screen.queryByTestId('remove-mac-block')).toBeNull()
    expect(callsTo(b, 'auth.reauth')).toEqual([])
    expect(callsTo(b, 'system.removeThisMac')).toEqual([])
  })
})
