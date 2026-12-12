// @vitest-environment jsdom
/**
 * P9.73s (M-187): *Remove AETERNA from this Mac*. A partner on a Mac sees
 * what is deleted, what stays and what only they can remove; the dialog
 * asks for the password and a typed REMOVE, then calls `auth.reauth` and
 * `system.removeThisMac`, and shows main's answer, or its refusal. Anyone
 * but a partner, and every partner off a Mac, gets `hidden`, and nothing is
 * called. Made-up data only, with a fake main process.
 *
 * P9.73t: Settings → Backups mounts the block whatever the networkFolders
 * switch says: after the backups with the switch off, after *The data
 * folder* with it on. On win32 the section's page is today's, switch off and
 * on: the two snapshots were taken from BackupsSection.tsx as it was before
 * P9.73t (at 7eee0eb), with the clock fixed, and the changed file must match
 * them. React's own ids (useId) are numbered by where a component sits, so
 * they are compared by order of appearance (sameIds).
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BackupsSection from '@renderer/screens/settings/BackupsSection'
import { RemoveMacBlockView } from '@renderer/screens/settings/RemoveMacBlockView'
import { useRemoveMac } from '@renderer/screens/settings/useRemoveMac'
import { callsTo, installBridge, ok, PARTNER, refuse, renderWithApp, type Answer, type FakeBridge } from '../clients/kit'
import * as backupKit from '../backup/kit'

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

// ── Settings → Backups (P9.73t) ──────────────────────────────────────────────

const NOW = new Date('2026-12-01T10:00:00.000Z')
const DATA = '/Users/test/Library/Application Support/AETERNA CRM'

function section(role: 'partner' | 'manager' = 'partner'): backupKit.FakeBridge {
  return backupKit.installBridge(
    {
      'backup.status': () =>
        backupKit.ok(
          backupKit.overview({
            lastBackup: { at: '2026-12-01T09:00:00.000Z', kind: 'automatic', fileName: 'AETERNA CRM backup - Test Practice LLP - 2026-12-01 09.00.aeterna' },
            nextDue: '2026-12-02T09:00:00.000Z'
          })
        ),
      'backup.list': () => backupKit.ok([]),
      'recovery.status': () => backupKit.ok(backupKit.sheet()),
      'licence.status': () => backupKit.ok({ readOnly: false, state: 'trial', holder: null }),
      'data.location': () => backupKit.ok({ root: DATA, kind: 'local' })
    },
    role
  )
}

/**
 * React's own ids (useId, ':r0:') name where a component sits in the tree, so any new component
 * renumbers them though the page is the same; each is replaced by its order of first appearance.
 */
function sameIds(html: string): string {
  const seen = new Map<string, string>()
  return html.replace(/:r[0-9a-z]+:/g, (id) => {
    if (!seen.has(id)) seen.set(id, `:id${seen.size + 1}:`)
    return seen.get(id) as string
  })
}

/** Renders the section and waits until it has read what it reads on opening. */
async function renderSection(networkFolders: boolean, bridge: backupKit.FakeBridge, partner = true): Promise<HTMLElement> {
  const { container } = backupKit.renderWithApp(<BackupsSection networkFolders={networkFolders} />)
  expect(await screen.findByText('Last backup')).toBeTruthy()
  if (networkFolders && partner) expect(await screen.findByTestId('data-folder-path')).toBeTruthy()
  await waitFor(() => {
    const read = ['backup.status', 'backup.list', 'recovery.status', ...(networkFolders && partner ? ['licence.status', 'data.location'] : [])]
    for (const channel of read) expect(backupKit.callsTo(bridge, channel).length).toBeGreaterThan(0)
  })
  await new Promise((r) => setTimeout(r, 20))
  return container
}

describe('Remove AETERNA from this Mac in Settings → Backups (P9.73t)', () => {
  afterEach(() => {
    vi.useRealTimers()
    delete window.aeterna
  })

  it('shows the block after the backups, spaced from them, with the networkFolders switch off', async () => {
    setPlatform('darwin')
    const bridge = section()
    await renderSection(false, bridge)
    const block = await screen.findByTestId('remove-mac-block')
    expect(block.parentElement?.className).toBe('mt-6')
    expect(screen.queryByTestId('data-folder-block')).toBeNull()
  })

  it('shows the block after The data folder, in the same column, with the switch on', async () => {
    setPlatform('darwin')
    const bridge = section()
    await renderSection(true, bridge)
    const block = await screen.findByTestId('remove-mac-block')
    const folder = screen.getByTestId('data-folder-block')
    expect(block.parentElement).toBe(folder.parentElement)
    expect(folder.nextElementSibling).toBe(block)
    expect(within(block).getByTestId('remove-mac-open')).toBeTruthy()
  })

  it.each([false, true])('is not shown to a manager on a Mac (switch on: %s)', async (networkFolders) => {
    setPlatform('darwin')
    const bridge = section('manager')
    await renderSection(networkFolders, bridge, false)
    expect(screen.queryByTestId('remove-mac-block')).toBeNull()
  })

  it.each([false, true])('on win32 the section is today’s, with the switch on: %s', async (networkFolders) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
    setPlatform('win32')
    const bridge = section()
    const container = await renderSection(networkFolders, bridge)
    expect(screen.queryByTestId('remove-mac-block')).toBeNull()
    expect(backupKit.callsTo(bridge, 'auth.reauth')).toEqual([])
    expect(sameIds(container.innerHTML)).toMatchSnapshot()
  })

  // P9.73aa (pass 358, B4-CB4-1): the page alone could not show it, so the channels are compared too. Off a Mac the
  // block's hook is never mounted: with the switch off the section asks for nothing about the person or the licence,
  // and with it on only what The data folder asked for before (as at 3fe6939).
  it.each([
    [false, ['appearance.get', 'backup.list', 'backup.status', 'recovery.status']],
    [true, ['appearance.get', 'auth.status', 'backup.list', 'backup.status', 'data.location', 'licence.status', 'recovery.status']]
  ])('on win32, with the switch on: %s, the section calls only today’s channels', async (networkFolders, today) => {
    setPlatform('win32')
    const bridge = section()
    await renderSection(networkFolders, bridge)
    await new Promise((r) => setTimeout(r, 50))
    expect([...new Set(bridge.calls.map((c) => c.channel))].sort()).toEqual(today)
  })
})
