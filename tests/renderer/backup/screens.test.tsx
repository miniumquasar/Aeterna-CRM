// @vitest-environment jsdom
/**
 * The backup domain's screens: typing the key from the recovery sheet (a box
 * per group, slips named, pasting the whole key), Settings → Backups (what it
 * shows, Back up now, restore and delete asking first, partners only), the
 * recovery sheet prompt, the database status banner and the unlock page;
 * and *The data folder* in Settings → Backups (P6.7, behind the
 * networkFolders switch): both badges, **Move the practice…** explaining
 * backup and restore and calling nothing, **Open the folder**, the read-only
 * state, and the block's absence with the switch off.
 */
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { recoveryGroups } from '@shared/domain/recovery'
import { RecoveryKeyInput, emptyRecoveryGroups } from '@renderer/components/recovery/RecoveryKeyInput'
import { RecoveryPrompt } from '@renderer/components/recovery/RecoveryPrompt'
import { UnlockApp } from '@renderer/components/recovery/UnlockApp'
import { DatabaseStatusBanner } from '@renderer/components/system/DatabaseStatusBanner'
import BackupsSection from '@renderer/screens/settings/BackupsSection'
import { backup, callsTo, installBridge, ok, overview, refuse, renderWithApp, sheet } from './kit'
import { licenceStatus } from '../licence/fixtures'

afterEach(() => {
  cleanup()
  delete window.aeterna
  window.sessionStorage.clear()
})

const KEY = '0f1e2d3c4b5a69788796a5b4c3d2e1f000112233445566778899aabbccddeeff'

function KeyBox({ onGroups }: { onGroups?: (g: string[]) => void }): JSX.Element {
  const [groups, setGroups] = useState(emptyRecoveryGroups)
  return (
    <RecoveryKeyInput
      groups={groups}
      onChange={(g) => {
        setGroups(g)
        onGroups?.(g)
      }}
    />
  )
}

describe('typing the key from the recovery sheet', () => {
  it('moves on as each group fills, ticks the good ones and names a slip', async () => {
    renderWithApp(<KeyBox />)
    const groups = recoveryGroups(KEY)
    const user = userEvent.setup()
    await user.click(screen.getByLabelText('Group 1 of 13'))
    await user.keyboard(groups[0].toLowerCase())
    expect(screen.getByLabelText('Group 1 of 13')).toHaveProperty('value', groups[0])
    expect(document.activeElement).toBe(screen.getByLabelText('Group 2 of 13'))
    expect(screen.getByText('1 of 13 groups check out.')).toBeTruthy()
    const slip = `${groups[1].slice(0, 4)}${groups[1][4] === 'A' ? 'B' : 'A'}`
    await user.keyboard(slip)
    expect(screen.getByText(/typing slip in group 2/)).toBeTruthy()
    expect(screen.getByLabelText('Group 2 of 13').getAttribute('aria-invalid')).toBe('true')
  })

  it('takes the whole key pasted into the first box, and goes back a box on Backspace', async () => {
    renderWithApp(<KeyBox />)
    const groups = recoveryGroups(KEY)
    const first = screen.getByLabelText('Group 1 of 13')
    fireEvent.paste(first, { clipboardData: { getData: () => groups.join(' ') } })
    for (let i = 0; i < 13; i++) expect(screen.getByLabelText(`Group ${i + 1} of 13`)).toHaveProperty('value', groups[i])
    expect(screen.getByText('All 13 groups check out.')).toBeTruthy()
    const user = userEvent.setup()
    await user.clear(screen.getByLabelText('Group 5 of 13'))
    await user.keyboard('{Backspace}')
    expect(document.activeElement).toBe(screen.getByLabelText('Group 4 of 13'))
  })

  it('says when a character isn’t one the sheet uses', async () => {
    renderWithApp(<KeyBox />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Group 1 of 13'), 'AUB')
    expect(screen.getByText('“U” isn’t used on the recovery sheet. Check group 1.')).toBeTruthy()
  })
})

describe('Settings → Backups', () => {
  it('shows where the backups stand, the folder and every backup, and backs up now', async () => {
    const bridge = installBridge({
      'backup.status': () => ok(overview()),
      'backup.list': () => ok([backup(2, { test: { at: new Date().toISOString(), ok: true, summary: 'Everything restores.', problems: [], testedBy: 'Pat Partner' } }), backup(1, { kind: 'manual', madeBy: 'Pat Partner', note: 'Before the year end' })]),
      'backup.create': () => ok({ backup: backup(3, { kind: 'manual' }), newDocuments: 0, fellBack: null }),
      'recovery.status': () => ok(sheet({ needed: false, last: { at: new Date().toISOString(), by: 'Pat Partner', method: 'pdf' } }))
    })
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText('Last backup')).toBeTruthy()
    expect(screen.getByText('Every day at 12:30')).toBeTruthy()
    expect(screen.getByText('AETERNA CRM’s own folder')).toBeTruthy()
    expect(screen.getByText(/If this PC’s drive fails/)).toBeTruthy()
    expect(await screen.findByText('Restores')).toBeTruthy()
    expect(screen.getByText(/Backed up by Pat Partner/)).toBeTruthy()
    expect(screen.getByText('Not tested')).toBeTruthy()
    expect(screen.getByText(/Saved as a PDF by Pat Partner/)).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(callsTo(bridge, 'backup.create')).toHaveLength(1))
  })

  it('asks before deleting and before restoring, naming the backup', async () => {
    const bridge = installBridge({
      'backup.status': () => ok(overview()),
      'backup.list': () => ok([backup(1)]),
      'backup.delete': () => ok(overview({ count: 0 })),
      'backup.restore': () => ok({ pending: { fileName: backup(1).fileName, backupMadeAt: backup(1).createdAt, requestedBy: 'Pat Partner', requestedAt: new Date().toISOString(), clients: 412, documents: 3, changesKey: false }, documentsToRestore: 3, warnings: [], restarting: false }),
      'recovery.status': () => ok(sheet())
    })
    renderWithApp(<BackupsSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /^Delete the backup made/ }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Delete this backup?')).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(callsTo(bridge, 'backup.delete')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: /^Delete the backup made/ }))
    await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete backup' }))
    await waitFor(() => expect(callsTo(bridge, 'backup.delete')).toEqual([{ id: 1 }]))

    await user.click(screen.getByRole('button', { name: /^Restore the backup made/ }))
    const restoreDialog = await screen.findByRole('alertdialog')
    expect(within(restoreDialog).getByText(/everything changed since then is replaced/)).toBeTruthy()
    await user.click(within(restoreDialog).getByRole('button', { name: 'Prepare the restore' }))
    await waitFor(() => expect(callsTo(bridge, 'backup.restore')).toEqual([{ id: 1 }]))
  })

  it('keeps restore and delete to partners', async () => {
    installBridge({ 'backup.status': () => ok(overview({ canRestore: false })), 'backup.list': () => ok([backup(1)]), 'recovery.status': () => ok(sheet({ canPrint: false })) }, 'manager')
    renderWithApp(<BackupsSection />)
    expect(await screen.findByRole('button', { name: /^Test the backup made/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Restore the backup made/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Delete the backup made/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Restore from a file…' })).toBeNull()
    expect(await screen.findByText('A partner saves and prints the recovery sheet.')).toBeTruthy()
  })

  it('shows a restore waiting, the last failure, and says when backups can’t be made', async () => {
    installBridge({
      'backup.status': () =>
        ok(
          overview({
            pendingRestore: { fileName: 'x.aeterna', backupMadeAt: '2026-10-18T11:30:00.000Z', requestedBy: 'Pat Partner', requestedAt: new Date().toISOString(), clients: 3, documents: 0, changesKey: false },
            lastError: { at: '2026-10-19T11:30:00.000Z', message: 'The backup folder’s drive is full, so no backup was made.' }
          })
        ),
      'backup.list': () => ok([]),
      'recovery.status': () => ok(sheet())
    })
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText(/A restore is waiting/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Restart now' })).toBeTruthy()
    expect(screen.getByText(/drive is full/)).toBeTruthy()
    expect(screen.getByText('No backups yet')).toBeTruthy()
    cleanup()
    installBridge({ 'backup.status': () => ok(overview({ available: false, unavailableReason: 'The database key file can’t be read just now.' })), 'backup.list': () => ok([]) })
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText('Backups can’t be made here')).toBeTruthy()
  })
})

describe('Settings → Backups → a backup file opened from Finder (P9.72i)', () => {
  const realPlatform = document.documentElement.dataset.platform
  afterEach(() => {
    if (realPlatform === undefined) delete document.documentElement.dataset.platform
    else document.documentElement.dataset.platform = realPlatform
  })

  /** What the section shows, in order: each heading and button, by its name. */
  const outline = (root: HTMLElement): string[] =>
    [...root.querySelectorAll('h2, h3, button, [role="alert"], [role="status"]')].map((e) => `${e.tagName.toLowerCase()}: ${(e.getAttribute('aria-label') ?? e.textContent ?? '').trim()}`)

  it('on Windows, without the marker, draws the section as before', async () => {
    document.documentElement.dataset.platform = 'win32'
    installBridge({ 'backup.status': () => ok(overview({ lastBackup: null, nextDue: null, settings: { automatic: false, time: '12:30', folder: null } })), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet()) })
    const { container } = renderWithApp(<BackupsSection />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    expect(outline(container)).toMatchInlineSnapshot(`
      [
        "button: Back up now",
        "button: Restore from a file…",
        "button: Open the backup folder",
        "h3: Automatic backups",
        "button: ",
        "h3: Where backups go",
        "button: Choose a folder…",
        "h3: Backups",
        "button: Made",
        "button: Holds",
        "button: Size",
        "button: Test",
        "h2: No backups yet",
        "h3: Recovery sheet",
      ]
    `)
  })

  const OPENED = 'AETERNA CRM backup - Test Practice LLP - 2026-12-01 12.30.aeterna'
  const chosen = { token: 'tok-1', summary: { fileName: OPENED, createdAt: '2026-12-01T12:30:00.000Z', appVersion: '1.0.0', keyFingerprint: '4415-DECD', kind: 'automatic', clients: 412, documents: 0, documentsInFolder: 0, bytes: 2_250_000, ownKey: true } }

  it('on a Mac offers the file by name, opening the restore dialog, whose file comes from the main process', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const bridge = installBridge({ 'backup.status': () => ok(overview({ openedFromFinder: { name: OPENED } })), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet()), 'backup.chooseFile': () => ok(chosen) })
    renderWithApp(<BackupsSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: `Restore the backup you opened (${OPENED})` }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Restore from a backup')).toBeTruthy()
    // The dialog's own Choose asks the main process, which answers with the held file and no dialog of its own (P9.72g).
    await user.click(within(dialog).getByRole('button', { name: 'Choose a backup file…' }))
    await waitFor(() => expect(callsTo(bridge, 'backup.chooseFile')).toHaveLength(1))
    expect(await within(dialog).findByTitle(OPENED)).toBeTruthy()
  })

  it('shows nothing new on a normal visit, to a manager, or off a Mac', async () => {
    document.documentElement.dataset.platform = 'darwin'
    installBridge({ 'backup.status': () => ok(overview()), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet()) })
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    expect(screen.queryByText(/Restore the backup you opened/)).toBeNull()
    expect(screen.queryByText('You opened a backup file in Finder')).toBeNull()
    cleanup()
    installBridge({ 'backup.status': () => ok(overview({ canRestore: false, openedFromFinder: { name: OPENED } })), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet({ canPrint: false })) }, 'manager')
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    expect(screen.queryByText(/Restore the backup you opened/)).toBeNull()
    cleanup()
    document.documentElement.dataset.platform = 'win32'
    installBridge({ 'backup.status': () => ok(overview({ openedFromFinder: { name: OPENED } })), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet()) })
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    expect(screen.queryByText(/Restore the backup you opened/)).toBeNull()
  })
})

describe('Settings → Backups → the offer follows the file opened from Finder (P9.72r)', () => {
  const realPlatform = document.documentElement.dataset.platform
  afterEach(() => {
    if (realPlatform === undefined) delete document.documentElement.dataset.platform
    else document.documentElement.dataset.platform = realPlatform
  })

  const OPENED = 'AETERNA CRM backup - Test Practice LLP - 2026-12-03 12.30.aeterna'
  const chosen = { token: 'tok-3', summary: { fileName: OPENED, createdAt: '2026-12-03T12:30:00.000Z', appVersion: '1.0.0', keyFingerprint: '4415-DECD', kind: 'automatic', clients: 412, documents: 0, documentsInFolder: 0, bytes: 2_250_000, ownKey: true } }
  const BACKUPS = { route: 'settings', params: { section: 'backups' } }
  /** A main process holding a file opened from Finder until backup.chooseFile takes it, as app-links.ts does. */
  const holding = (held: boolean) => {
    let file = held
    const bridge = installBridge({
      'backup.status': () => ok(overview(file ? { openedFromFinder: { name: OPENED } } : {})),
      'backup.list': () => ok([]),
      'recovery.status': () => ok(sheet()),
      'backup.chooseFile': () => {
        file = false
        return ok(chosen)
      }
    })
    return { bridge, hold: () => (file = true) }
  }
  const OFFER = `Restore the backup you opened (${OPENED})`
  /** The section behind a switch, so it can be closed and opened again with the same query client. */
  function Switchable(): JSX.Element {
    const [shown, setShown] = useState(true)
    return (
      <>
        <button type="button" onClick={() => setShown((s) => !s)}>
          Switch the section
        </button>
        {shown ? <BackupsSection /> : null}
      </>
    )
  }

  it('on a Mac, choosing the held file and closing the dialog takes the offer away', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const { bridge } = holding(true)
    renderWithApp(<BackupsSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: OFFER }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Choose a backup file…' }))
    expect(await within(dialog).findByTitle(OPENED)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(callsTo(bridge, 'backup.status')).toHaveLength(2))
    await waitFor(() => expect(screen.queryByRole('button', { name: OFFER })).toBeNull())
  })

  it('on a Mac, a file held while the section is on screen is offered, and a request for another place reads nothing', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const { bridge, hold } = holding(false)
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    expect(callsTo(bridge, 'backup.status')).toHaveLength(1)
    act(() => bridge.fire('app.openRequested', { route: 'clientFile', params: { id: 7 } }))
    expect(callsTo(bridge, 'backup.status')).toHaveLength(1)
    hold()
    act(() => bridge.fire('app.openRequested', BACKUPS))
    expect(await screen.findByRole('button', { name: OFFER })).toBeTruthy()
    expect(callsTo(bridge, 'backup.status')).toHaveLength(2)
  })

  it('on a Mac, the section opened again within 10 s reads backup.status afresh', async () => {
    document.documentElement.dataset.platform = 'darwin'
    const { bridge, hold } = holding(false)
    renderWithApp(<Switchable />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Switch the section' }))
    expect(screen.queryByText('No backups yet')).toBeNull()
    hold()
    await user.click(screen.getByRole('button', { name: 'Switch the section' }))
    expect(await screen.findByRole('button', { name: OFFER })).toBeTruthy()
    expect(callsTo(bridge, 'backup.status')).toHaveLength(2)
  })

  it('on Windows reads backup.status no more than before: not after a choose, not on a request, not on opening again', async () => {
    document.documentElement.dataset.platform = 'win32'
    const { bridge } = holding(false)
    renderWithApp(<Switchable />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Restore from a file…' }))
    const dialog = await screen.findByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Choose a backup file…' }))
    expect(await within(dialog).findByTitle(OPENED)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    act(() => bridge.fire('app.openRequested', BACKUPS))
    await user.click(screen.getByRole('button', { name: 'Switch the section' }))
    await user.click(screen.getByRole('button', { name: 'Switch the section' }))
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    // Let any read that would follow be sent before counting.
    await new Promise((r) => setTimeout(r, 50))
    expect(callsTo(bridge, 'backup.status')).toHaveLength(1)
  })
})

describe('Settings → Backups → a low battery on a Mac (P9.72k)', () => {
  const realPlatform = document.documentElement.dataset.platform
  const nav = navigator as Navigator & { getBattery?: unknown }
  afterEach(() => {
    delete nav.getBattery
    if (realPlatform === undefined) delete document.documentElement.dataset.platform
    else document.documentElement.dataset.platform = realPlatform
  })
  const NOTE = 'Your Mac’s battery is low. Connect the charger before a long backup.'
  const lowBattery = () => {
    const getBattery = vi.fn(() => Promise.resolve({ level: 0.12, charging: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
    nav.getBattery = getBattery
    return getBattery
  }
  const answers = { 'backup.status': () => ok(overview()), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet()), 'backup.create': () => ok({ backup: backup(3, { kind: 'manual' }), newDocuments: 0, fellBack: null }) }

  it('on a Mac says so by Back up now, and blocks nothing', async () => {
    document.documentElement.dataset.platform = 'darwin'
    lowBattery()
    const bridge = installBridge(answers)
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText(NOTE)).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(callsTo(bridge, 'backup.create')).toHaveLength(1))
  })

  it('never shows the note off a Mac, nor asks for the battery', async () => {
    document.documentElement.dataset.platform = 'win32'
    const getBattery = lowBattery()
    installBridge(answers)
    renderWithApp(<BackupsSection />)
    expect(await screen.findByText('No backups yet')).toBeTruthy()
    expect(screen.queryByText(NOTE)).toBeNull()
    expect(getBattery).not.toHaveBeenCalled()
  })
})

describe('Restore from a file → a low battery on a Mac (P9.72l)', () => {
  const realPlatform = document.documentElement.dataset.platform
  const nav = navigator as Navigator & { getBattery?: unknown }
  afterEach(() => {
    delete nav.getBattery
    if (realPlatform === undefined) delete document.documentElement.dataset.platform
    else document.documentElement.dataset.platform = realPlatform
  })
  const NOTE = 'Your Mac’s battery is low. Connect the charger before a long restore.'
  const chosen = { token: 'tok-2', summary: { fileName: 'AETERNA CRM backup - Test Practice LLP - 2026-12-02 12.30.aeterna', createdAt: '2026-12-02T12:30:00.000Z', appVersion: '1.0.0', keyFingerprint: '4415-DECD', kind: 'automatic', clients: 412, documents: 0, documentsInFolder: 0, bytes: 2_250_000, ownKey: true } }
  const openDialog = async (platform: string) => {
    document.documentElement.dataset.platform = platform
    const getBattery = vi.fn(() => Promise.resolve({ level: 0.08, charging: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
    nav.getBattery = getBattery
    const bridge = installBridge({ 'backup.status': () => ok(overview()), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet()), 'backup.chooseFile': () => ok(chosen) })
    renderWithApp(<BackupsSection />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Restore from a file…' }))
    return { dialog: await screen.findByRole('dialog'), user, bridge, getBattery }
  }

  it('on a Mac says so in the dialog, before and after choosing the file, and blocks nothing', async () => {
    const { dialog, user, bridge } = await openDialog('darwin')
    expect(await within(dialog).findByText(NOTE)).toBeTruthy()
    await user.click(within(dialog).getByRole('button', { name: 'Choose a backup file…' }))
    await waitFor(() => expect(callsTo(bridge, 'backup.chooseFile')).toHaveLength(1))
    expect(await within(dialog).findByTitle(chosen.summary.fileName)).toBeTruthy()
    expect(within(dialog).getByText(NOTE)).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Prepare the restore' }).hasAttribute('disabled')).toBe(false)
  })

  it('never shows the note off a Mac, nor asks for the battery', async () => {
    const { dialog, getBattery } = await openDialog('win32')
    expect(within(dialog).getByText('Choose a backup file…')).toBeTruthy()
    expect(within(dialog).queryByText(NOTE)).toBeNull()
    expect(getBattery).not.toHaveBeenCalled()
  })
})

describe('Settings → Backups → The data folder', () => {
  const LOCAL = 'C:\\Users\\Pat\\AppData\\Roaming\\AETERNA CRM'
  const SHARE = '\\\\NAS01\\practice\\AETERNA CRM'
  const backups = { 'backup.status': () => ok(overview()), 'backup.list': () => ok([]), 'recovery.status': () => ok(sheet()) }

  /** Waits until the section and the block have read what they read on opening. */
  async function settled(bridge: ReturnType<typeof installBridge>): Promise<void> {
    expect(await screen.findByTestId('data-folder-path')).toBeTruthy()
    await waitFor(() => {
      for (const channel of ['backup.status', 'backup.list', 'recovery.status', 'licence.status', 'data.location']) expect(callsTo(bridge, channel).length).toBeGreaterThan(0)
    })
    await new Promise((r) => setTimeout(r, 20))
  }

  it('shows the path with the This PC badge, and opens the folder', async () => {
    const bridge = installBridge({ ...backups, 'data.location': () => ok({ root: LOCAL, kind: 'local' }), 'system.openDataFolder': () => ok({ opened: true }) })
    renderWithApp(<BackupsSection networkFolders />)
    await settled(bridge)
    const block = screen.getByTestId('data-folder-block')
    expect(within(block).getByText('The data folder')).toBeTruthy()
    expect(within(block).getByText('This PC')).toBeTruthy()
    expect(within(block).queryByText('Shared network folder, one PC at a time')).toBeNull()
    expect(screen.getByTestId('data-folder-path').textContent).toBe(LOCAL)
    expect(within(block).getByText(/Kept in this PC’s own data folder/)).toBeTruthy()
    expect(screen.getByText('Last backup')).toBeTruthy()
    expect(callsTo(bridge, 'system.openDataFolder')).toHaveLength(0)
    await userEvent.setup().click(screen.getByTestId('data-folder-open'))
    await waitFor(() => expect(callsTo(bridge, 'system.openDataFolder')).toHaveLength(1))
  })

  it('shows a shared network folder with its badge', async () => {
    const bridge = installBridge({ ...backups, 'data.location': () => ok({ root: SHARE, kind: 'network' }) })
    renderWithApp(<BackupsSection networkFolders />)
    await settled(bridge)
    const block = screen.getByTestId('data-folder-block')
    expect(within(block).getByText('Shared network folder, one PC at a time')).toBeTruthy()
    expect(within(block).queryByText('This PC')).toBeNull()
    expect(screen.getByTestId('data-folder-path').textContent).toBe(SHARE)
    expect(within(block).getByText(/The key stays on each PC, never on the share/)).toBeTruthy()
  })

  it('explains moving the practice through a backup and a restore, and calls nothing', async () => {
    const bridge = installBridge({ ...backups, 'data.location': () => ok({ root: SHARE, kind: 'network' }) })
    renderWithApp(<BackupsSection networkFolders />)
    await settled(bridge)
    const before = bridge.calls.length
    const user = userEvent.setup()
    await user.click(screen.getByTestId('data-folder-move'))
    const dialog = await screen.findByRole('dialog', { name: 'Move the practice' })
    expect(within(dialog).getByText(/Nothing is moved from here/)).toBeTruthy()
    const steps = within(dialog).getByTestId('data-folder-move-steps')
    expect(within(steps).getByText('1. Make a backup here')).toBeTruthy()
    expect(within(steps).getByText('2. Start AETERNA CRM in the new place')).toBeTruthy()
    expect(within(steps).getByText('3. Restore the backup there')).toBeTruthy()
    expect(within(steps).getByText(/make a new practice there through the first run/)).toBeTruthy()
    expect(within(steps).getByText(/Type the key from the recovery sheet when asked/)).toBeTruthy()
    expect(within(dialog).getByText(/nothing is deleted or changed/)).toBeTruthy()
    const close = within(dialog)
      .getAllByRole('button', { name: 'Close' })
      .find((b) => !b.hasAttribute('data-dialog-close'))
    expect(close).toBeTruthy()
    await user.click(close as HTMLElement)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Move the practice' })).toBeNull())
    await new Promise((r) => setTimeout(r, 20))
    expect(bridge.calls.slice(before)).toEqual([])
  })

  it('is shown with its buttons off while AETERNA CRM is read-only', async () => {
    const bridge = installBridge({
      ...backups,
      'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })),
      'data.location': () => ok({ root: LOCAL, kind: 'local' }),
      'system.openDataFolder': () => ok({ opened: true })
    })
    renderWithApp(<BackupsSection networkFolders />)
    await settled(bridge)
    const block = screen.getByTestId('data-folder-block')
    await waitFor(() => expect(within(block).getByText(/AETERNA CRM is read-only because the licence ended/)).toBeTruthy())
    expect(within(block).getByText('This PC')).toBeTruthy()
    expect(screen.getByTestId('data-folder-path').textContent).toBe(LOCAL)
    const move = screen.getByTestId('data-folder-move')
    const open = screen.getByTestId('data-folder-open')
    expect(move).toHaveProperty('disabled', true)
    expect(open).toHaveProperty('disabled', true)
    fireEvent.click(move)
    fireEvent.click(open)
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByRole('dialog', { name: 'Move the practice' })).toBeNull()
    expect(callsTo(bridge, 'system.openDataFolder')).toHaveLength(0)
  })

  it('isn’t there with the switch off, and reads nothing; nor for managers', async () => {
    const bridge = installBridge({ ...backups, 'data.location': () => ok({ root: LOCAL, kind: 'local' }) })
    renderWithApp(<BackupsSection networkFolders={false} />)
    expect(await screen.findByText('Last backup')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('data-folder-block')).toBeNull()
    expect(screen.queryByText('The data folder')).toBeNull()
    expect(callsTo(bridge, 'data.location')).toHaveLength(0)
    cleanup()
    const managers = installBridge({ ...backups, 'backup.status': () => ok(overview({ canRestore: false })), 'recovery.status': () => ok(sheet({ canPrint: false })), 'data.location': () => ok({ root: LOCAL, kind: 'local' }) }, 'manager')
    renderWithApp(<BackupsSection networkFolders />)
    expect(await screen.findByText('Last backup')).toBeTruthy()
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByTestId('data-folder-block')).toBeNull()
    expect(callsTo(managers, 'data.location')).toHaveLength(0)
  })
})

describe('the recovery sheet prompt', () => {
  it('asks partners until the sheet is saved or printed, and nobody else', async () => {
    installBridge({ 'recovery.status': () => ok(sheet()) })
    renderWithApp(<RecoveryPrompt />)
    expect(await screen.findByText('Save or print the recovery sheet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save as PDF…' })).toBeTruthy()
    cleanup()
    installBridge({ 'recovery.status': () => ok(sheet({ needed: false })) })
    const { container } = renderWithApp(<RecoveryPrompt />)
    await waitFor(() => expect(callsTo(window.aeterna as never, 'recovery.status')).toHaveLength(1))
    expect(container.textContent).toBe('')
  })

  it('saves the sheet, asking for the password when it is needed again', async () => {
    let first = true
    const bridge = installBridge({
      'recovery.status': () => ok(sheet()),
      'recovery.savePdf': () => {
        if (first) {
          first = false
          return refuse('forbidden', 'For your security, enter your password again to print the recovery sheet.', 'reauth')
        }
        return ok({ done: true, status: sheet({ needed: false }) })
      },
      'auth.reauth': () => ok({ until: new Date(Date.now() + 300_000).toISOString() })
    })
    const { ReauthHost } = await import('@renderer/components/session/ReauthDialog')
    renderWithApp(
      <>
        <RecoveryPrompt />
        <ReauthHost />
      </>
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save as PDF…' }))
    const password = await screen.findByTestId('reauth-password')
    await user.type(password, 'a made-up password{Enter}')
    await waitFor(() => expect(callsTo(bridge, 'recovery.savePdf')).toHaveLength(2))
  })
})

describe('the database status banner', () => {
  it('shows start-up notices until put away, the database’s health, and backups that need a look', async () => {
    installBridge({
      'system.databaseStatus': () =>
        ok({
          health: 'locked',
          healthMessage: 'Another program is holding the practice database, so changes can’t be saved just now.',
          freeBytes: null,
          notices: [{ id: 'n1', level: 'info', message: 'Restored the backup made 18 Oct 2026, 12:30.', at: new Date().toISOString() }],
          backup: { problem: 'The last backup was made 5 days ago.' },
          checkedAt: new Date().toISOString()
        })
    })
    renderWithApp(<DatabaseStatusBanner />)
    expect(await screen.findByText('Changes can’t be saved just now')).toBeTruthy()
    expect(screen.getByText('The last backup was made 5 days ago.')).toBeTruthy()
    expect(screen.getByText('Restored the backup made 18 Oct 2026, 12:30.')).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Hide until AETERNA CRM next starts' }))
    expect(screen.queryByText('Restored the backup made 18 Oct 2026, 12:30.')).toBeNull()
  })

  it('says nothing when all is well', async () => {
    installBridge({ 'system.databaseStatus': () => ok({ health: 'ok', healthMessage: null, freeBytes: 1e11, notices: [], backup: null, checkedAt: new Date().toISOString() }) })
    const { container } = renderWithApp(<DatabaseStatusBanner />)
    await waitFor(() => expect(callsTo(window.aeterna as never, 'system.databaseStatus')).toHaveLength(1))
    expect(container.textContent).toBe('')
  })
  it('says nothing after one failed check, says so after three in a row, and checks again', async () => {
    let answer: unknown = refuse('internal', 'The status couldn’t be read.')
    const bridge = installBridge({ 'system.databaseStatus': () => answer })
    const { container } = renderWithApp(<DatabaseStatusBanner />)
    await waitFor(() => expect(callsTo(bridge, 'system.databaseStatus')).toHaveLength(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(container.textContent).toBe('')
    bridge.fire('system.statusChanged', { at: new Date().toISOString() })
    await waitFor(() => expect(callsTo(bridge, 'system.databaseStatus')).toHaveLength(2))
    await new Promise((r) => setTimeout(r, 20))
    expect(container.textContent).toBe('')
    bridge.fire('system.statusChanged', { at: new Date().toISOString() })
    expect(await screen.findByText('The database’s status couldn’t be checked')).toBeTruthy()
    answer = ok({ health: 'ok', healthMessage: null, freeBytes: 1e11, notices: [], backup: null, checkedAt: new Date().toISOString() })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(container.textContent).toBe(''))
  })
})

describe('the unlock page', () => {
  it('explains the problem, checks the key as typed, and unlocks', async () => {
    const groups = recoveryGroups(KEY)
    const bridge = installBridge({
      'unlock.status': () => ok({ active: true, problem: 'missing_key', dataFolder: 'C:\\Users\\Pat\\AppData\\Roaming\\AETERNA CRM' }),
      'unlock.submit': () => ok({ unlocked: true, fingerprint: '4415-DECD' })
    })
    renderWithApp(<UnlockApp />)
    expect(await screen.findByText('The database key file is missing.')).toBeTruthy()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(screen.getByText(/Type the key from the recovery sheet: 13 groups/)).toBeTruthy()
    expect(callsTo(bridge, 'unlock.submit')).toHaveLength(0)
    fireEvent.paste(screen.getByLabelText('Group 1 of 13'), { clipboardData: { getData: () => groups.join('') } })
    await user.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByText('Unlocked')).toBeTruthy()
    expect(callsTo(bridge, 'unlock.submit')).toEqual([{ recoveryKey: groups.join(' ') }])
  })

  it('shows a refusal against the group it names', async () => {
    const groups = recoveryGroups(KEY)
    installBridge({
      'unlock.status': () => ok({ active: true, problem: 'wrong_key', dataFolder: null }),
      'unlock.submit': () => refuse('invalid', 'This key (fingerprint 1234-ABCD) doesn’t open the practice database on this computer.', 'recoveryKey')
    })
    renderWithApp(<UnlockApp />)
    fireEvent.paste(await screen.findByLabelText('Group 1 of 13'), { clipboardData: { getData: () => groups.join('') } })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Unlock' }))
    expect(await screen.findByText(/doesn’t open the practice database/)).toBeTruthy()
  })
})
