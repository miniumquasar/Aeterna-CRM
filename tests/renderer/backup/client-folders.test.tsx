// @vitest-environment jsdom
/**
 * Settings → Backups while the practice keeps client folders (block 11B; 08
 * §5.6): putting them back from a backup in the list or from a file, asking
 * first and saying where they go; for partners only; and the section as it
 * was while the switch is off. Made-up data only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BackupRecord } from '@shared/contracts/backup'
import type { Role } from '@shared/domain/roles'
import { ReauthHost } from '@renderer/components/session/ReauthDialog'
import BackupsSection from '@renderer/screens/settings/BackupsSection'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { backup, callsTo, installBridge, ok, overview, refuse, renderWithApp, sheet, type Answer, type FakeBridge } from './kit'

const PLACE = 'D:\\Made-up practice\\Clients'
const CAME = { expected: 1_240, putBack: 1_238, numbered: 0, alreadyThere: 2, notInFolder: 0, damaged: 0, refused: 0, stopped: null }
const HELD = { state: 'included', files: 1_240, missing: 0 } as const
const FROM_THE_LIST = /^Put the client folders back from the backup made /
const FROM_A_FILE = 'Put client folders back from a file…'

const watched = () => ({ success: vi.spyOn(toast, 'success'), warning: vi.spyOn(toast, 'warning'), error: vi.spyOn(toast, 'error') })
let notices: ReturnType<typeof watched>
beforeEach(() => {
  notices = watched()
})
afterEach(() => {
  cleanup()
  delete window.aeterna
  window.sessionStorage.clear()
})

function section(table: Record<string, Answer> = {}, { role = 'partner', clientFolders = true }: { role?: Role; clientFolders?: boolean } = {}): FakeBridge {
  const bridge = installBridge(
    {
      'backup.status': () => ok(overview({ canRestore: role === 'partner' })),
      'backup.list': () => ok([backup(2, { clientFolders: HELD }), backup(1)]),
      'backup.restoreClientFolders': () => ok(CAME),
      'fileLocation.get': () => ok({ state: 'ready', path: PLACE }),
      'files.scanNow': () => refuse('conflict', 'made up: a scan is running'),
      'recovery.status': () => ok(sheet({ canPrint: false })),
      ...table
    },
    role
  )
  Object.assign(bridge.info, { switches: { clientFolders } })
  renderWithApp(
    <>
      <BackupsSection />
      <ReauthHost />
    </>
  )
  return bridge
}
const question = async (): Promise<ReturnType<typeof within>> => within(await screen.findByRole('alertdialog'))

describe('Settings → Backups with client folders', () => {
  it('puts them back from a backup in the list, saying first where they go and what is left alone', async () => {
    const bridge = section()
    const user = userEvent.setup()
    expect(await screen.findByText('Client folders: 1,240 files')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: FROM_THE_LIST }))
    let asked = await question()
    expect(asked.getByText('Put the client folders back?')).toBeTruthy()
    expect(asked.getByText(/holds 1,240 files from the client folders/).textContent).toContain(PLACE)
    expect(asked.getByText(/Nothing there is overwritten, moved or deleted\./)).toBeTruthy()
    await user.click(asked.getByRole('button', { name: 'Cancel' }))
    expect(callsTo(bridge, 'backup.restoreClientFolders')).toEqual([])
    await user.click(screen.getByRole('button', { name: FROM_THE_LIST }))
    asked = await question()
    await user.click(asked.getByRole('button', { name: 'Put them back' }))
    await waitFor(() => expect(notices.success).toHaveBeenCalledExactlyOnceWith('The client folders are back', { description: '1,238 files put back, and 2 already there.' }))
    expect(callsTo(bridge, 'backup.restoreClientFolders')).toEqual([{ id: 2 }])
    // They are looked for straight away; that a scan is running already is no trouble of the person's.
    await waitFor(() => expect(callsTo(bridge, 'files.scanNow')).toHaveLength(1))
    expect(notices.error).not.toHaveBeenCalled()
  })

  it('says for longer what went wrong, and looks for no files when none was put back', async () => {
    const bridge = section({ 'backup.restoreClientFolders': () => ok({ ...CAME, putBack: 0, alreadyThere: 0, stopped: 'full' }) })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: FROM_THE_LIST }))
    await user.click((await question()).getByRole('button', { name: 'Put them back' }))
    await waitFor(() => expect(notices.error).toHaveBeenCalledExactlyOnceWith('The client folders weren’t all put back', { description: expect.stringContaining('1,240 files not reached.') as string, durationMs: 12_000 }))
    expect(callsTo(bridge, 'files.scanNow')).toEqual([])
  })

  it('asks for the password when it is needed again, and changes nothing without it', async () => {
    let confirmed = false
    const bridge = section({
      'backup.restoreClientFolders': () => (confirmed ? ok(CAME) : refuse('forbidden', 'made up: the password is needed', 'reauth')),
      'auth.reauth': () => {
        confirmed = true
        return ok({ until: new Date(Date.now() + 300_000).toISOString() })
      }
    })
    const user = userEvent.setup()
    const putBack = async (): Promise<void> => {
      await user.click(await screen.findByRole('button', { name: FROM_THE_LIST }))
      await user.click((await question()).getByRole('button', { name: 'Put them back' }))
      await screen.findByTestId('reauth-password')
    }
    await putBack()
    expect(screen.getByRole('dialog').textContent).toContain('To put client folders back')
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(notices.error).not.toHaveBeenCalled()
    await putBack()
    await user.type(screen.getByTestId('reauth-password'), 'a made-up password{Enter}')
    await waitFor(() => expect(notices.success).toHaveBeenCalledExactlyOnceWith('The client folders are back', { description: '1,238 files put back, and 2 already there.' }))
    expect(callsTo(bridge, 'backup.restoreClientFolders')).toHaveLength(3)
  })

  it('passes on a refusal in its own words', async () => {
    section({ 'backup.restoreClientFolders': () => refuse('conflict', 'A made-up refusal.') })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: FROM_THE_LIST }))
    await user.click((await question()).getByRole('button', { name: 'Put them back' }))
    await waitFor(() => expect(notices.error).toHaveBeenCalledExactlyOnceWith('The client folders weren’t put back', { description: 'A made-up refusal.' }))
  })

  it('leads to Settings → Client folders when their place isn’t ready on this PC', async () => {
    const bridge = section({ 'fileLocation.get': () => ok({ state: 'unset' }) })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: FROM_THE_LIST }))
    const asked = await question()
    expect(asked.getByText('The client folders aren’t ready on this PC')).toBeTruthy()
    await user.click(asked.getByRole('button', { name: 'Open Client folders' }))
    await waitFor(() => expect(useRouter.getState().location).toMatchObject({ id: 'settings', params: { section: 'clientFolders' } }))
    expect(callsTo(bridge, 'backup.restoreClientFolders')).toEqual([])
  })

  it('puts them back from a file, by the token it was given', async () => {
    const summary = { fileName: 'made-up.aeterna', createdAt: '2026-12-20T11:30:00.000Z', appVersion: '5.1.0', keyFingerprint: 'X', kind: 'manual', clients: 2, documents: 0, documentsInFolder: 0, clientFiles: 3, bytes: 10, ownKey: true }
    let chosen: unknown = null
    const bridge = section({ 'backup.chooseFile': () => ok(chosen) })
    const user = userEvent.setup()
    const button = await screen.findByRole('button', { name: FROM_A_FILE })
    // Nothing chosen, then two that can't be used, each without a question.
    await user.click(button)
    for (const [over, why] of [
      [{ clientFiles: 0 }, 'That one holds no files from the client folders.'],
      [{ ownKey: false }, 'That one was made with another key. Only a backup made with this PC’s key can put them back.']
    ] as const) {
      chosen = { token: 'T', summary: { ...summary, ...over } }
      await user.click(button)
      await waitFor(() => expect(notices.error).toHaveBeenLastCalledWith('Choose another backup', { description: why }))
    }
    expect(screen.queryByRole('alertdialog')).toBeNull()
    chosen = { token: 'T', summary }
    await user.click(button)
    const asked = await question()
    expect(asked.getByText(/holds 3 files from the client folders/)).toBeTruthy()
    await user.click(asked.getByRole('button', { name: 'Put them back' }))
    await waitFor(() => expect(callsTo(bridge, 'backup.restoreClientFolders')).toEqual([{ token: 'T' }]))
    expect(callsTo(bridge, 'backup.chooseFile')).toHaveLength(4)
  })

  it('says what a backup just made holds of them, or that it hasn’t got them', async () => {
    const made = (clientFolders: BackupRecord['clientFolders'], fellBack: string | null = null): unknown => ok({ backup: backup(3, { clientFolders, clients: 2, documents: 1 }), newDocuments: 0, fellBack })
    const answers = [
      made(HELD),
      made({ state: 'none', files: 0, missing: 0 }),
      made({ state: 'unreachable', files: 0, missing: 0 }),
      made({ state: 'no_room', files: 0, missing: 0 }, 'A made-up reason.')
    ]
    section({ 'backup.create': () => answers.shift() })
    const user = userEvent.setup()
    const button = await screen.findByRole('button', { name: 'Back up now' })
    for (const description of ['2 clients, 1 document and 1,240 client-folder files, checked as it was written.', '2 clients and 1 document, checked as it was written.']) {
      await user.click(button)
      await waitFor(() => expect(notices.success).toHaveBeenLastCalledWith('Backup made', { description }))
    }
    for (const description of [
      'The drive or the share they are on didn’t answer. Everything else is in it.',
      'The backup folder’s drive hasn’t room for them. Everything else is in it. A made-up reason.'
    ]) {
      await user.click(button)
      await waitFor(() => expect(notices.warning).toHaveBeenLastCalledWith('Backup made, without the client folders', { description, durationMs: 12_000 }))
    }
  })

  it('shows a manager what each holds, and leaves putting back to partners', async () => {
    section({}, { role: 'manager' })
    expect(await screen.findByText('Client folders: 1,240 files')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /client folders/i })).toBeNull()
  })

  it('is as it always was while they are switched off, and asks nothing of them', async () => {
    const bridge = section({ 'backup.create': () => ok({ backup: backup(3, { clientFolders: { state: 'unreachable', files: 0, missing: 0 }, clients: 2, documents: 1 }), newDocuments: 0, fellBack: null }) }, { clientFolders: false })
    expect(await screen.findAllByRole('button', { name: /^Test the backup made/ })).toHaveLength(2)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Back up now' }))
    await waitFor(() => expect(notices.success).toHaveBeenCalledExactlyOnceWith('Backup made', { description: '2 clients and 1 document, checked as it was written.' }))
    expect(screen.queryByText(/client folders/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /client folders/i })).toBeNull()
    expect(callsTo(bridge, 'fileLocation.get')).toEqual([])
  })
})
