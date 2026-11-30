// @vitest-environment jsdom
/**
 * Home's quick actions, pinned as they are before they move onto their hook
 * and presenter (06_Plan §3H, P3.163a): the buttons in the Quick actions
 * group, Back up now only for partners and managers, Add a client and New
 * task opening their dialogs and Home read again when one closes, Log a
 * call choosing the client and opening their conversation with the call
 * form (or Cancel, going nowhere), and Back up now with its toasts. A fake
 * main process and made-up data only; nothing reaches the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from '@renderer/components/ui'
import { useApiQuery } from '@renderer/lib/api'
import { QuickActions } from '@renderer/screens/home/QuickActions'
import { useRouter } from '@renderer/stores/router'
import { PARTNER, callsTo, installBridge, ok, refuse, renderWithApp, type Answer } from '../clients/kit'

beforeEach(() => {
  useRouter.getState().reset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
})

/** A made-up client, as the client search finds it. */
const CLIENT = { id: 7, code: 'CL0007', name: 'Alder Joinery Ltd', type: 'company', status: 'active', noLonger: null, matchedOn: null, sameName: false }

/** A made-up backup, as `backup.create` answers it. */
const MADE = { backup: { id: 4, fileName: 'aeterna-2026-10-27-1000.aeternabackup' }, newDocuments: 0, fellBack: null }

/** Who is signed in, by role. */
const signedInAs = (role: 'partner' | 'manager' | 'staff'): Answer => () =>
  ok({ setupNeeded: false, setupComplete: true, signedIn: true, actor: { ...PARTNER, id: role === 'partner' ? 1 : 3, name: role === 'partner' ? 'Pat Partner' : 'Sam Staff', role }, firmName: 'Alder & Birch LLP' })

/** Stands in for Home: it reads the summary, so a quick action that reads Home again shows as another `home.summary` call. */
function HomeSummaryReader(): null {
  useApiQuery('home.summary', undefined)
  return null
}

function draw(table: Record<string, Answer> = {}): ReturnType<typeof installBridge> {
  const bridge = installBridge({
    'licence.status': () => ok({ readOnly: false }),
    'home.summary': () => ok({}),
    'clients.nextCode': () => ok({ code: 'CL0043' }),
    'clients.search': () => ok([CLIENT]),
    ...table
  })
  renderWithApp(
    <>
      <HomeSummaryReader />
      <QuickActions />
    </>
  )
  return bridge
}

const group = (): ReturnType<typeof within> => within(screen.getByRole('group', { name: 'Quick actions' }))

/** Waits until `home.summary` has been read once, then gives how many times. */
async function summaryReads(bridge: ReturnType<typeof installBridge>): Promise<number> {
  await waitFor(() => expect(callsTo(bridge, 'home.summary').length).toBeGreaterThan(0))
  return callsTo(bridge, 'home.summary').length
}

describe('what the quick actions show', () => {
  it('offers Add a client, New task, Log a call and, for a partner, Back up now', async () => {
    draw()
    await waitFor(() => expect(group().getByRole('button', { name: 'Back up now' })).toBeTruthy())
    expect(group().getAllByRole('button').map((b: HTMLElement) => b.textContent?.trim())).toEqual(['Add a client', 'New task', 'Log a call', 'Back up now'])
    expect(screen.getByTestId('home-add-client')).toBeTruthy()
    expect(screen.getByTestId('home-new-task')).toBeTruthy()
    expect(screen.getByTestId('home-log-call')).toBeTruthy()
    expect(screen.getByTestId('home-back-up')).toBeTruthy()
  })

  it('offers Back up now to a manager but not to staff', async () => {
    draw({ 'auth.status': signedInAs('manager') })
    await waitFor(() => expect(group().getByRole('button', { name: 'Back up now' })).toBeTruthy())
    cleanup()

    const bridge = draw({ 'auth.status': signedInAs('staff') })
    await waitFor(() => expect(callsTo(bridge, 'auth.status').length).toBeGreaterThan(0))
    await screen.findByRole('button', { name: 'Log a call' })
    expect(group().getAllByRole('button').map((b: HTMLElement) => b.textContent?.trim())).toEqual(['Add a client', 'New task', 'Log a call'])
    expect(screen.queryByTestId('home-back-up')).toBeNull()
  })
})

describe('Add a client and New task', () => {
  it('opens Add a client, and reads Home again when it closes', async () => {
    const bridge = draw()
    const user = userEvent.setup()
    const before = await summaryReads(bridge)
    await user.click(group().getByRole('button', { name: 'Add a client' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add a client' }))
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a client' })).toBeNull())
    await waitFor(() => expect(callsTo(bridge, 'home.summary').length).toBeGreaterThan(before))
  })

  it('opens New task, and reads Home again when it closes', async () => {
    const bridge = draw()
    const user = userEvent.setup()
    const before = await summaryReads(bridge)
    await user.click(group().getByRole('button', { name: 'New task' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New task' }))
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New task' })).toBeNull())
    await waitFor(() => expect(callsTo(bridge, 'home.summary').length).toBeGreaterThan(before))
  })
})

describe('Log a call', () => {
  it('waits for a client, then opens their conversation with the call form and reads Home again', async () => {
    const bridge = draw()
    const user = userEvent.setup()
    const before = await summaryReads(bridge)
    await user.click(group().getByRole('button', { name: 'Log a call' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Log a call' }))
    expect(dialog.getByText('Choose the client. The call form opens on their conversation.')).toBeTruthy()
    const logIt = (): HTMLButtonElement => dialog.getByRole('button', { name: 'Log the call' }) as HTMLButtonElement
    expect(logIt().disabled).toBe(true)

    await user.type(dialog.getByRole('combobox'), 'Alder')
    await user.click(await dialog.findByRole('option', { name: /Alder Joinery Ltd/ }))
    expect(dialog.getByText('Alder Joinery Ltd')).toBeTruthy()
    expect(logIt().disabled).toBe(false)

    await user.click(logIt())
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Log a call' })).toBeNull())
    expect(useRouter.getState().location).toEqual({ id: 'communications', params: { clientId: 7, log: 'call' } })
    await waitFor(() => expect(callsTo(bridge, 'home.summary').length).toBeGreaterThan(before))
  })

  it('closes on Cancel and goes nowhere', async () => {
    draw()
    const user = userEvent.setup()
    const start = useRouter.getState().location
    await user.click(await screen.findByRole('button', { name: 'Log a call' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Log a call' }))
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Log a call' })).toBeNull())
    expect(useRouter.getState().location).toEqual(start)
  })
})

describe('Back up now', () => {
  it('makes a backup and says so with its file name', async () => {
    const bridge = draw({ 'backup.create': () => ok(MADE) })
    const success = vi.spyOn(toast, 'success')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('Backup made', { description: MADE.backup.fileName }))
    expect(callsTo(bridge, 'backup.create')).toHaveLength(1)
  })

  it('says why when the backup couldn’t be made', async () => {
    draw({ 'backup.create': () => refuse('internal', 'The backup folder can’t be written to.') })
    const failure = vi.spyOn(toast, 'error')
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(failure).toHaveBeenCalledWith('The backup couldn’t be made', { description: 'The backup folder can’t be written to.' }))
  })
})
