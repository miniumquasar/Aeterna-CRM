// @vitest-environment jsdom
/**
 * P11.16a: Settings → Client folders (ClientFoldersSection), drawn against a
 * stand-in API in each state of the place: none chosen, this PC not
 * connected, the folder out of reach, the wrong folder, ready; what a
 * partner, a manager and a member of staff are each shown and offered
 * (staff: the state alone, with no path and no last scan, and no step but
 * Scan now); the question about a folder that already has things in it, with
 * its token sent back on a yes; a refusal in the main process's own words
 * under the buttons; the section while AETERNA CRM is read-only. And the
 * section's place in the Settings list, which it takes only while the
 * clientFolders switch is on.
 *
 * P11.28b: Scan now, for everyone once the place is ready: busy while the
 * scan runs, also for someone who left the section and came back; what the
 * toast says when it ends; a refusal under the row; open while the app is
 * read-only; and the place read again when `files.changed` arrives.
 * Made-up folders only.
 */
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { switchesFromArguments } from '@shared/files-and-messages'
import type { FileLocationMismatch } from '@shared/contracts/files'
import type { Role } from '@shared/domain/roles'
import type { AeternaBridge } from '@shared/ipc/bridge'
import ClientFoldersSection from '@renderer/screens/settings/ClientFoldersSection'
import { sectionsFor, SETTINGS_SECTIONS } from '@renderer/screens/settings/sections'
import { toast } from '@renderer/stores/toast'
import { asStaff, callsTo, installBridge, location, ok, PLACE, refuse, renderWithApp, scan, type FakeBridge } from './kit'
import { licenceStatus } from '../licence/fixtures'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

const state = (): string | null => screen.getByTestId('client-folders-state').textContent
const words = (): string | null => screen.getByTestId('client-folders-words').textContent
const CHOOSE = 'Choose where client folders are kept…'
const CONNECT = 'Connect this PC…'
const SCAN = 'Scan now'
const button = (name: string): HTMLElement | null => screen.queryByRole('button', { name })

describe('Settings → Client folders', () => {
  it('says no place is chosen yet, and lets a partner choose one in the window the app shows', async () => {
    let chosen = false
    const bridge = installBridge({
      'fileLocation.get': () => ok(location(chosen ? 'ready' : 'unset')),
      'fileLocation.choose': () => {
        chosen = true
        return ok(location('ready'))
      }
    })
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(state()).toBe('Not chosen yet')
    expect(words()).toBe('Client folders have no place yet.')
    expect(screen.getByText(/plain files: anyone who can open the folder can read them/)).toBeTruthy()
    expect(screen.getByText(/Identity documents, and any file you seal, stay encrypted in the app\./)).toBeTruthy()
    expect(screen.queryByTestId('client-folders-path')).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: CHOOSE }))
    await waitFor(() => expect(state()).toBe('Ready'))
    // Nothing is sent with the call: the folder comes from the main process's own window.
    expect(callsTo(bridge, 'fileLocation.choose')).toEqual([undefined])
    expect(screen.getByTestId('client-folders-path').textContent).toBe(PLACE)
    expect(button(CHOOSE)).toBeNull()
  })

  it.each(['manager', 'staff'] as const)('tells a %s that a partner chooses the place, and offers no button', async (role) => {
    installBridge({ 'fileLocation.get': () => ok(role === 'staff' ? asStaff('unset') : location('unset')) }, role)
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByText('A partner chooses where client folders are kept.')).toBeTruthy()
    expect(button(CHOOSE)).toBeNull()
    expect(button(CONNECT)).toBeNull()
  })

  it('asks about a folder that already has things in it, in the main process’s words, and sends its token back on a yes', async () => {
    const QUESTION = 'That folder already has things in it. If they are this practice’s own client folders, AETERNA CRM uses the folder as it is and moves or changes nothing in it.'
    let chosen = false
    const bridge = installBridge({
      'fileLocation.get': () => ok(location(chosen ? 'ready' : 'unset')),
      'fileLocation.choose': (req) => {
        if ((req as { token?: string } | undefined)?.token !== 'made-up-token') return ok({ confirm: 'own', token: 'made-up-token', message: QUESTION })
        chosen = true
        return ok(location('ready'))
      }
    })
    renderWithApp(<ClientFoldersSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: CHOOSE }))
    const asked = await screen.findByRole('alertdialog')
    expect(within(asked).getByText('Use this folder for the practice’s client folders?')).toBeTruthy()
    expect(within(asked).getByText(QUESTION)).toBeTruthy()
    await user.click(within(asked).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(callsTo(bridge, 'fileLocation.choose')).toEqual([undefined])
    expect(state()).toBe('Not chosen yet')

    await user.click(screen.getByRole('button', { name: CHOOSE }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Use this folder' }))
    await waitFor(() => expect(state()).toBe('Ready'))
    expect(callsTo(bridge, 'fileLocation.choose')).toEqual([undefined, undefined, { token: 'made-up-token' }])
  })

  it('shows a refusal in the main process’s own words under the button, until the next try', async () => {
    const REFUSAL = 'That folder is kept by OneDrive, which copies what it holds to the internet. Choose a folder on this PC, an external drive or a network share.'
    let refusing = true
    installBridge({ 'fileLocation.get': () => ok(location('unset')), 'fileLocation.choose': () => (refusing ? refuse('conflict', REFUSAL) : ok(null)) })
    renderWithApp(<ClientFoldersSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: CHOOSE }))
    expect((await screen.findByRole('alert')).textContent).toBe(REFUSAL)
    expect(state()).toBe('Not chosen yet')
    // The person closes the folder window on the next try: nothing changes, and the old refusal goes.
    refusing = false
    await user.click(screen.getByRole('button', { name: CHOOSE }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(state()).toBe('Not chosen yet')
  })

  it('lets a manager connect this PC when it isn’t at the place', async () => {
    let connected = false
    const bridge = installBridge(
      {
        'fileLocation.get': () => ok(location(connected ? 'ready' : 'unconnected')),
        'fileLocation.connect': () => {
          connected = true
          return ok(location('ready'))
        }
      },
      'manager'
    )
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(state()).toBe('This PC isn’t connected')
    expect(words()).toBe('The practice’s client folders have a place, but this PC isn’t connected to it yet.')
    expect(button(CHOOSE)).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: CONNECT }))
    await waitFor(() => expect(state()).toBe('Ready'))
    expect(callsTo(bridge, 'fileLocation.connect')).toEqual([undefined])
  })

  it('asks a partner about a folder that lost its marker, and connects it with the token', async () => {
    const QUESTION = 'That folder isn’t marked as this practice’s client folders: the small file that marks it is missing or can’t be read.'
    let connected = false
    const bridge = installBridge({
      'fileLocation.get': () => ok(location(connected ? 'ready' : 'mismatch')),
      'fileLocation.connect': (req) => {
        if ((req as { token?: string } | undefined)?.token !== 'made-up-token') return ok({ confirm: 'own', token: 'made-up-token', message: QUESTION })
        connected = true
        return ok(location('ready'))
      }
    })
    renderWithApp(<ClientFoldersSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: CONNECT }))
    const asked = await screen.findByRole('alertdialog')
    expect(within(asked).getByText('Connect this PC to this folder?')).toBeTruthy()
    expect(within(asked).getByText(QUESTION)).toBeTruthy()
    await user.click(within(asked).getByRole('button', { name: 'Connect this PC' }))
    await waitFor(() => expect(state()).toBe('Ready'))
    expect(callsTo(bridge, 'fileLocation.connect')).toEqual([undefined, { token: 'made-up-token' }])
  })

  it('says when this PC’s own note of the place is from a newer version', async () => {
    installBridge({ 'fileLocation.get': () => ok(location('unconnected', { newerFile: true })) }, 'manager')
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-words')).toBeTruthy()
    expect(words()).toMatch(/was written by a newer version of AETERNA CRM: update this PC, then connect it\.$/)
  })

  it('shows the path, Try again and Connect this PC when the folder can’t be reached', async () => {
    const bridge = installBridge({ 'fileLocation.get': () => ok(location('unreachable')) }, 'manager')
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(state()).toBe('Can’t be reached')
    expect(words()).toBe('The client folders can’t be reached just now. A drive may be unplugged, or the share may be off.')
    expect(screen.getByTestId('client-folders-path').textContent).toBe(PLACE)
    expect(button(CONNECT)).toBeTruthy()
    const before = callsTo(bridge, 'fileLocation.get').length
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'fileLocation.get').length).toBeGreaterThan(before))
  })

  it.each([
    ['no_marker', /It has no marker: the small file that says whose client folders these are\./],
    ['damaged_marker', /Its marker, the small file that says whose client folders these are, can’t be read\./],
    ['newer_marker', /It was set up by a newer version of AETERNA CRM\. Update this PC, then try again\./],
    ['other_practice', /It holds another practice’s client folders\./]
  ] as const)('says why the folder this PC is connected to is the wrong one: %s', async (mismatch: FileLocationMismatch, sentence) => {
    installBridge({ 'fileLocation.get': () => ok(location('mismatch', { mismatch })) }, 'manager')
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(state()).toBe('Not the practice’s folder')
    expect(words()).toMatch(/^The folder this PC is connected to isn’t the practice’s client folders\. /)
    expect(words()).toMatch(sentence)
    expect(screen.getByTestId('client-folders-path').textContent).toBe(PLACE)
    expect(button(CONNECT)).toBeTruthy()
  })

  it('shows a manager the path, when the place was chosen, the last scan and Open the folder', async () => {
    const bridge = installBridge(
      {
        'fileLocation.get': () => ok(location('ready', { lastScan: scan({ complete: false, problem: 'The time for one scan ran out.' }) })),
        'fileLocation.open': () => ok({ opened: true })
      },
      'manager'
    )
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(state()).toBe('Ready')
    expect(words()).toBe('This PC is connected to the practice’s client folders.')
    expect(screen.getByTestId('client-folders-path').textContent).toBe(PLACE)
    expect(screen.getByText(/^The place was chosen on /)).toBeTruthy()
    expect(button(CHOOSE)).toBeNull()
    expect(button(CONNECT)).toBeNull()

    const last = within(screen.getByTestId('client-folders-last-scan'))
    expect(screen.getByRole('heading', { name: 'The last scan' })).toBeTruthy()
    expect(last.getByText('Hourly check')).toBeTruthy()
    expect(last.getByText('18,250')).toBeTruthy()
    expect(last.getByText('412')).toBeTruthy()
    for (const label of ['When', 'Why', 'Folders', 'Files', 'Added', 'Changed', 'Moved', 'Missing', 'Found again']) expect(last.getByText(label)).toBeTruthy()
    expect(last.getByText('Not finished: it carries on at the next scan.')).toBeTruthy()
    expect(last.getByText('The time for one scan ran out.')).toBeTruthy()

    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the folder' }))
    await waitFor(() => expect(callsTo(bridge, 'fileLocation.open')).toEqual([undefined]))
  })

  it('says the folders haven’t been scanned yet, and says so when the folder can’t be opened', async () => {
    const REFUSAL = 'The client folders couldn’t be opened in a window on this PC.'
    installBridge({ 'fileLocation.get': () => ok(location('ready')), 'fileLocation.open': () => refuse('unavailable', REFUSAL) })
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByText('The folders haven’t been scanned yet.')).toBeTruthy()
    expect(screen.queryByTestId('client-folders-last-scan')).toBeNull()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open the folder' }))
    expect((await screen.findByRole('alert')).textContent).toBe(REFUSAL)
  })

  it.each([
    ['unset', 'Not chosen yet', 'A partner chooses where client folders are kept.'],
    ['unconnected', 'This PC isn’t connected', 'A manager or a partner connects this PC.'],
    ['mismatch', 'Not the practice’s folder', 'A manager or a partner connects this PC.'],
    ['ready', 'Ready', 'Managers and partners see where the folder is and can open it.']
  ] as const)('shows a member of staff the state alone while it is %s: no path, no last scan, and no step but Scan now', async (place, badge, who) => {
    const bridge = installBridge({ 'fileLocation.get': () => ok(asStaff(place)) }, 'staff')
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(state()).toBe(badge)
    expect(screen.getByText(who)).toBeTruthy()
    expect(screen.queryByTestId('client-folders-path')).toBeNull()
    expect(screen.queryByText('The last scan')).toBeNull()
    expect(screen.queryByText('The folders haven’t been scanned yet.')).toBeNull()
    for (const name of [CHOOSE, CONNECT, 'Open the folder']) expect(button(name)).toBeNull()
    expect(button(SCAN) !== null).toBe(place === 'ready')
    expect(document.body.textContent).not.toContain('NAS01')
    for (const channel of ['fileLocation.choose', 'fileLocation.connect', 'fileLocation.open']) expect(callsTo(bridge, channel)).toEqual([])
  })

  it('offers a member of staff Try again, and nothing else, when the folder can’t be reached', async () => {
    const bridge = installBridge({ 'fileLocation.get': () => ok(asStaff('unreachable')) }, 'staff')
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(screen.queryByTestId('client-folders-path')).toBeNull()
    expect(button(CONNECT)).toBeNull()
    expect(screen.getByText('A manager or a partner connects this PC.')).toBeTruthy()
    const before = callsTo(bridge, 'fileLocation.get').length
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(callsTo(bridge, 'fileLocation.get').length).toBeGreaterThan(before))
  })

  it('says when client folders are switched off, and when their place can’t be read', async () => {
    installBridge({ 'fileLocation.get': () => ok({ state: 'off' }) })
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByText('Client folders aren’t switched on')).toBeTruthy()
    expect(screen.queryByTestId('client-folders-section')).toBeNull()
    cleanup()

    let failing = true
    installBridge({ 'fileLocation.get': () => (failing ? refuse('internal', 'Something went wrong. Try again, and if it keeps happening, restart AETERNA CRM.') : ok(location('unset'))) })
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByText('The client folders’ place couldn’t be read')).toBeTruthy()
    failing = false
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
  })

  it.each([
    ['choosing the place', 'unset', CHOOSE, 'fileLocation.choose'],
    ['connecting this PC', 'unconnected', CONNECT, 'fileLocation.connect'],
    ['a scan asked for here', 'ready', SCAN, 'files.scanNow']
  ] as const)('marks every client’s list of files stale after %s, so a Files tab reads where the place stands again', async (_what, before, step, channel) => {
    let done = false
    installBridge({
      'fileLocation.get': () => ok(location(done ? 'ready' : before)),
      [channel]: () => {
        done = true
        return ok(channel === 'files.scanNow' ? scan({ cause: 'manual' }) : location('ready'))
      }
    })
    const { client } = renderWithApp(<ClientFoldersSection />)
    // A list of files a Files tab read a moment ago, for two clients.
    const kept = [['files.list', { clientId: 7 }], ['files.list', { clientId: 8 }]] as const
    for (const key of kept) client.setQueryData(key, { location: before })
    expect(kept.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([false, false])
    await userEvent.setup().click(await screen.findByRole('button', { name: step }))
    await waitFor(() => expect(kept.map((key) => client.getQueryState(key)?.isInvalidated)).toEqual([true, true]))
  })

  it('explains itself while AETERNA CRM is read-only, and chooses nothing', async () => {
    const bridge = installBridge({
      'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })),
      'fileLocation.get': () => ok(location('unset')),
      'fileLocation.choose': () => ok(location('ready'))
    })
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByText(/You can’t choose where client folders are kept while the licence has ended/)).toBeTruthy()
    const choose = screen.getByRole('button', { name: CHOOSE })
    await waitFor(() => expect(choose.getAttribute('aria-disabled')).toBe('true'))
    await userEvent.setup().click(choose)
    await new Promise((r) => setTimeout(r, 20))
    expect(callsTo(bridge, 'fileLocation.choose')).toEqual([])
    expect(state()).toBe('Not chosen yet')
  })
})

/** Lets a test send the page an event, as the main process would. */
function withEvents(bridge: FakeBridge): (event: string, payload: unknown) => void {
  const listeners = new Map<string, Set<(payload: unknown) => void>>()
  bridge.on = ((event: string, listener: (payload: unknown) => void) => {
    const heard = listeners.get(event) ?? new Set()
    listeners.set(event, heard.add(listener))
    return () => void heard.delete(listener)
  }) as AeternaBridge['on']
  return (event, payload) => listeners.get(event)?.forEach((listener) => listener(payload))
}

/** A scan that ends when the test says so. */
function slowScan(): { answer: () => Promise<unknown>; end: (run: unknown) => void } {
  let end: (run: unknown) => void = () => undefined
  return { answer: () => new Promise((resolve) => (end = resolve)), end: (run) => end(run) }
}

const NOTHING = { added: 0, changed: 0, moved: 0, missing: 0, back: 0 }

describe('Settings → Client folders: Scan now', () => {
  it.each(['partner', 'manager', 'staff'] as const)('lets someone signed in as %s scan once the place is ready, and says what the scan found', async (role) => {
    const success = vi.spyOn(toast, 'success')
    let scanned = false
    const run = scan({ cause: 'manual', ...NOTHING, added: 3, missing: 1 })
    const bridge = installBridge(
      {
        'fileLocation.get': () => ok(role === 'staff' ? asStaff('ready') : location('ready', { lastScan: scanned ? run : null })),
        'files.scanNow': () => {
          scanned = true
          return ok(run)
        }
      },
      role
    )
    renderWithApp(<ClientFoldersSection />)
    await userEvent.setup().click(await screen.findByRole('button', { name: SCAN }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('The scan finished', { description: '3 added, 1 missing.' }))
    // Nothing is sent with the call.
    expect(callsTo(bridge, 'files.scanNow')).toEqual([undefined])
    if (role === 'staff') {
      expect(screen.queryByText('The last scan')).toBeNull()
    } else {
      // The place is read again, so the run is shown as the last scan, with why it ran.
      const last = within(await screen.findByTestId('client-folders-last-scan'))
      expect(last.getByText('Scan now')).toBeTruthy()
    }
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it.each(['unset', 'unconnected', 'unreachable', 'mismatch'] as const)('offers no scan while the place is %s', async (place) => {
    installBridge({ 'fileLocation.get': () => ok(location(place)) })
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByTestId('client-folders-state')).toBeTruthy()
    expect(button(SCAN)).toBeNull()
  })

  it('is busy while the scan runs, says work can go on, and is still busy for someone who left and came back', async () => {
    const success = vi.spyOn(toast, 'success')
    const slow = slowScan()
    const bridge = installBridge({ 'fileLocation.get': () => ok(asStaff('ready')), 'files.scanNow': slow.answer }, 'staff')
    function Visit(): JSX.Element {
      const [here, setHere] = useState(true)
      return (
        <>
          <button onClick={() => setHere(!here)}>{here ? 'Leave' : 'Come back'}</button>
          {here && <ClientFoldersSection />}
        </>
      )
    }
    renderWithApp(<Visit />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: SCAN }))

    await waitFor(() => expect(button(SCAN)?.getAttribute('aria-busy')).toBe('true'))
    expect((button(SCAN) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('Looking through the client folders. You can carry on working; a first scan of many files takes a few minutes…')

    await user.click(screen.getByRole('button', { name: 'Leave' }))
    expect(button(SCAN)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Come back' }))
    expect((await screen.findByRole('button', { name: SCAN })).getAttribute('aria-busy')).toBe('true')
    expect(screen.getByRole('status')).toBeTruthy()
    // One scan was asked for, not two.
    expect(callsTo(bridge, 'files.scanNow')).toEqual([undefined])

    await act(async () => slow.end(ok(scan({ cause: 'manual', ...NOTHING }))))
    await waitFor(() => expect(button(SCAN)?.getAttribute('aria-busy')).toBeNull())
    expect(screen.queryByRole('status')).toBeNull()
    expect(success).toHaveBeenCalledWith('The scan finished', { description: 'Nothing new, changed, moved or missing.' })
  })

  it('says when files are left to read, and gives the scan’s own sentence when it ended with a problem', async () => {
    const info = vi.spyOn(toast, 'info')
    const warning = vi.spyOn(toast, 'warning')
    const runs = [
      scan({ cause: 'manual', complete: false, ...NOTHING, added: 6, leftOver: 2 }),
      scan({ cause: 'manual', complete: false, ...NOTHING, added: 1204, leftOver: 1 }),
      scan({ cause: 'manual', complete: false, ...NOTHING, changed: 2 }),
      scan({ cause: 'manual', complete: false, ...NOTHING, problem: '3 places in the client folders could not be read.' })
    ]
    installBridge({ 'fileLocation.get': () => ok(asStaff('ready')), 'files.scanNow': () => ok(runs.shift()) }, 'staff')
    renderWithApp(<ClientFoldersSection />)
    const user = userEvent.setup()

    await user.click(await screen.findByRole('button', { name: SCAN }))
    await waitFor(() => expect(info).toHaveBeenCalledWith('The scan isn’t finished', { description: '6 added. 2 files are still to be read: scan again, or leave it to the next scan.' }))
    await user.click(screen.getByRole('button', { name: SCAN }))
    await waitFor(() => expect(info).toHaveBeenLastCalledWith('The scan isn’t finished', { description: '1,204 added. 1 file is still to be read: scan again, or leave it to the next scan.' }))
    await user.click(screen.getByRole('button', { name: SCAN }))
    await waitFor(() => expect(info).toHaveBeenLastCalledWith('The scan isn’t finished', { description: '2 changed. It carries on at the next scan.' }))
    await user.click(screen.getByRole('button', { name: SCAN }))
    await waitFor(() => expect(warning).toHaveBeenCalledWith('The scan finished with a problem', { description: '3 places in the client folders could not be read. Nothing new, changed, moved or missing.' }))
  })

  it('shows a refusal under the row in the main process’s own words, with no toast, until the next try', async () => {
    const REFUSAL = 'The client folders can’t be reached from this PC just now, so they can’t be scanned. Check that the drive is plugged in or the share is on, then scan again.'
    const tones = [vi.spyOn(toast, 'success'), vi.spyOn(toast, 'info'), vi.spyOn(toast, 'warning'), vi.spyOn(toast, 'error')]
    let refusing = true
    installBridge({ 'fileLocation.get': () => ok(asStaff('ready')), 'files.scanNow': () => (refusing ? refuse('conflict', REFUSAL) : ok(scan({ cause: 'manual' }))) }, 'staff')
    renderWithApp(<ClientFoldersSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: SCAN }))
    expect((await screen.findByRole('alert')).textContent).toBe(REFUSAL)
    for (const tone of tones) expect(tone).not.toHaveBeenCalled()

    refusing = false
    await user.click(screen.getByRole('button', { name: SCAN }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    // Every count that isn't nought, in the order and the words The last scan has them.
    await waitFor(() => expect(tones[0]).toHaveBeenCalledWith('The scan finished', { description: '7 added, 3 changed, 2 moved, 1 missing, 4 found again.' }))
  })

  it.each([
    [SCAN, 'files.scanNow'],
    ['Open the folder', 'fileLocation.open']
  ])('reads where the place stands again when %s is refused, so one that has gone doesn’t still say Ready', async (name, channel) => {
    let gone = false
    installBridge({
      'fileLocation.get': () => ok(location(gone ? 'unreachable' : 'ready')),
      [channel]: () => {
        gone = true
        return refuse('conflict', 'A made-up refusal.')
      }
    })
    renderWithApp(<ClientFoldersSection />)
    expect((await screen.findByTestId('client-folders-state')).textContent).toBe('Ready')
    await userEvent.setup().click(screen.getByRole('button', { name }))
    await waitFor(() => expect(screen.getByTestId('client-folders-state').textContent).toBe('Can’t be reached'))
    expect(screen.getByRole('alert').textContent).toBe('A made-up refusal.')
  })

  it('stays open while AETERNA CRM is read-only', async () => {
    const bridge = installBridge({
      'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })),
      'fileLocation.get': () => ok(location('ready')),
      'files.scanNow': () => ok(scan({ cause: 'manual', ...NOTHING }))
    })
    renderWithApp(<ClientFoldersSection />)
    const scanNow = await screen.findByRole('button', { name: SCAN })
    // Long enough for the licence to be read: a step the licence closes is marked by then (the test above).
    await new Promise((r) => setTimeout(r, 20))
    expect(scanNow.getAttribute('aria-disabled')).toBeNull()
    await userEvent.setup().click(scanNow)
    await waitFor(() => expect(callsTo(bridge, 'files.scanNow')).toEqual([undefined]))
  })

  it('reads the place again when a scan says files changed', async () => {
    let scans = 0
    const bridge = installBridge({ 'fileLocation.get': () => ok(location('ready', { lastScan: scans === 0 ? null : scan({ cause: 'change', ...NOTHING, added: scans }) })) }, 'manager')
    const send = withEvents(bridge)
    renderWithApp(<ClientFoldersSection />)
    expect(await screen.findByText('The folders haven’t been scanned yet.')).toBeTruthy()
    const before = callsTo(bridge, 'fileLocation.get').length

    scans = 1
    act(() => send('files.changed', { clientIds: [41], at: '2026-12-26T10:00:00.000Z' }))

    const last = within(await screen.findByTestId('client-folders-last-scan'))
    expect(last.getByText('A change in a folder')).toBeTruthy()
    expect(callsTo(bridge, 'fileLocation.get').length).toBe(before + 1)
  })
})

describe('the Settings list', () => {
  /** None of Phase 11's switches on, whatever they are. */
  const NONE_ON = switchesFromArguments([])
  const TODAY = ['appearance', 'account', 'firm', 'people', 'email', 'backups', 'licence', 'notifications', 'vault', 'companiesHouse', 'hmrc', 'assistant', 'import']

  it('is today’s thirteen sections while client folders are switched off', () => {
    expect(sectionsFor(NONE_ON).map((s) => s.id)).toEqual(TODAY)
    // The constant is off, and a test's stand-in bridge tells nothing, so the list the app draws is the same.
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual(TODAY)
  })

  it('gains Client folders after Backups, for everyone, while the switch is on', () => {
    const on = sectionsFor({ ...NONE_ON, clientFolders: true })
    expect(on.map((s) => s.id)).toEqual([...TODAY.slice(0, 6), 'clientFolders', ...TODAY.slice(6)])
    const section = on.find((s) => s.id === 'clientFolders')
    expect(section).toMatchObject({ title: 'Client folders', description: 'Where client files are kept, and the scan', minRole: 'staff' satisfies Role })
    // Every other section is the one it was, in the order it was in.
    expect(on.filter((s) => s.id !== 'clientFolders')).toEqual(sectionsFor(NONE_ON))
  })
})
