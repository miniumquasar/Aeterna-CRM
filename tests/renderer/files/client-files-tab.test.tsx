// @vitest-environment jsdom
/**
 * P11.49a: the client file's Files tab (ClientFilesTab), drawn against a
 * stand-in API: the list of files as the index has them, adding to a
 * sub-folder and adding sealed, opening, showing in the folder, and every
 * state of the place and of the client's folder with its one step and who
 * may take it. And the tab's place in the client file's tab list, which it
 * takes from Documents, under the same id, only while the clientFolders
 * switch is on. And, since P11.56, the list kept live: read again when the
 * main process says this client's files changed, and when the window comes
 * back to the front. Made-up clients, folders and files only.
 */
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FILES_AND_MESSAGES } from '@shared/files-and-messages'
import { CLIENT_FILE_TABS, clientFileTabsFor } from '@renderer/screens/clients/clientFileTabs'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { sortFiles, type FileSort } from '@renderer/screens/files/filesState'
import { useRouter } from '@renderer/stores/router'
import { toast } from '@renderer/stores/toast'
import { licenceStatus } from '../licence/fixtures'
import { callsTo, CLIENT_FOLDER, clientFiles, file, hearEvents, installBridge, ok, refuse, renderWithApp, TAGS, type Answer } from './kit'

const CLIENT = 7

beforeEach(() => {
  useRouter.getState().reset()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

const button = (name: string | RegExp): HTMLElement | null => screen.queryByRole('button', { name })
const notice = (): HTMLElement => screen.getByTestId('files-notice')
const table = (over: Record<string, Answer> = {}): Record<string, Answer> => ({ 'fileTags.list': () => ok(TAGS), ...over })

/** The tab, with a button that shows it the next client without drawing it afresh. */
function TwoClients(): JSX.Element {
  const [clientId, setClientId] = useState(CLIENT)
  return (
    <>
      <button type="button" onClick={() => setClientId(CLIENT + 1)}>
        The next client
      </button>
      <ClientFilesTab clientId={clientId} />
    </>
  )
}

describe('the client file’s tab list', () => {
  it('is today’s twelve tabs while client folders are switched off', () => {
    const tabs = clientFileTabsFor(FILES_AND_MESSAGES)
    expect(FILES_AND_MESSAGES.clientFolders).toBe(false)
    expect(tabs.map((t) => t.id)).toEqual(['overview', 'contacts', 'registers', 'deadlines', 'work', 'aml', 'communications', 'documents', 'references', 'companiesHouse', 'hmrc', 'issues'])
    expect(tabs.find((t) => t.id === 'documents')?.title).toBe('Documents')
    // The list the app goes by is that one: no bridge here says a switch is on.
    expect(CLIENT_FILE_TABS).toBe(tabs)
  })

  it('gives Documents’ place and id to Files while they are on, and changes no other tab', () => {
    const off = clientFileTabsFor(FILES_AND_MESSAGES)
    const on = clientFileTabsFor({ ...FILES_AND_MESSAGES, clientFolders: true })
    expect(on.map((t) => t.id)).toEqual(off.map((t) => t.id))
    const files = on.find((t) => t.id === 'documents')
    expect(files?.title).toBe('Files')
    expect(files?.component).not.toBe(off.find((t) => t.id === 'documents')?.component)
    for (const t of on) if (t.id !== 'documents') expect(t).toBe(off.find((o) => o.id === t.id))
  })
})

describe('the Files tab', () => {
  it('lists the client’s files as the index has them: name, folder, tags by name, size, when and by whom', async () => {
    installBridge(
      table({
        'files.list': () =>
          ok(
            clientFiles({
              files: [
                file({ id: 1, tags: [41, 11], note: 'Signed by both directors' }),
                file({ id: 2, fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', documentId: 90, source: 'app', addedBy: { id: 2, name: 'Morgan Manager' } }),
                file({ id: 3, fileName: 'Old letter.docx', extension: 'docx', state: 'missing', missingSince: '2026-12-20T08:00:00.000Z', subFolder: null, folder: '', sizeBytes: 1_048_576 })
              ]
            })
          )
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    // The files that are there in one table, and the missing one in a table of its own, last (P11.55).
    const rows = [...within(await screen.findByRole('table', { name: 'Files' })).getAllByRole('row'), ...within(screen.getByRole('table', { name: 'Files: Missing from the folder' })).getAllByRole('row').slice(1)]
    expect(rows).toHaveLength(4)
    const first = within(rows[1])
    expect(first.getByText('Accounts 2026.pdf')).toBeTruthy()
    expect(first.getByText('Signed by both directors')).toBeTruthy()
    // Its tags by name, in the list's own order (Category before the practice's own), whatever order the record has them in:
    // under the file's name, in the same cell, before the folder (which here is also called Accounts).
    expect(first.getAllByText(/^(Accounts|Signed)$/).map((el) => el.textContent)).toEqual(['Accounts', 'Signed', 'Accounts'])
    const nameCell = first.getByText('Accounts 2026.pdf').closest('td')
    expect(first.getByText('Signed').closest('td')).toBe(nameCell)
    expect(first.getByText('Signed by both directors').closest('td')).toBe(nameCell)
    expect(nameCell?.textContent).toContain('Tags: ')
    // A name or a note too long for its column is cut short on the screen, so each is whole in its hint; so is a folder's name.
    expect(first.getByText('Accounts 2026.pdf').getAttribute('title')).toBe('Accounts 2026.pdf')
    expect(first.getByText('Signed by both directors').getAttribute('title')).toBe('Signed by both directors')
    expect(first.getAllByText('Accounts')[1].getAttribute('title')).toBe('Accounts')
    // The columns, and which of them give way as the window narrows: size under 1,536 px, the two dates under 1,280 px.
    const headers = within(rows[0]).getAllByRole('columnheader')
    // (The first heading is the tick box for every row, and the last the buttons' column.)
    expect(headers.map((th) => th.textContent)).toEqual(['', 'File', 'Folder', 'Size', 'Modified', 'Added', ''])
    expect(headers.map((th) => (th.className.match(/hidden (\w+):table-cell/) ?? [])[1] ?? 'always')).toEqual(['always', 'always', 'always', '2xl', 'xl', 'xl', 'always'])
    // A file with no tags has no line for them.
    expect(first.getByText('Tags:')).toBeTruthy()
    expect(within(rows[2]).queryByText('Tags:')).toBeNull()
    expect(first.getByText('200 KB')).toBeTruthy()
    expect(first.getByText('10 Dec 2026')).toBeTruthy()
    expect(first.getByText('11 Dec 2026')).toBeTruthy()
    expect(first.getByText('Found in the folder')).toBeTruthy()
    // The files stand in name order until a heading is pressed, the missing one after them: Accounts 2026.pdf, Passport.jpg, then Old letter.docx.
    expect(rows.slice(1).map((row) => row.getAttribute('aria-label'))).toEqual(['Open Accounts 2026.pdf', 'Open Passport.jpg', 'Open Old letter.docx'])
    // A sealed file says so in a word, and lies in no folder; it names who added it.
    const sealed = within(rows[2])
    expect(sealed.getByText('Sealed')).toBeTruthy()
    expect(sealed.getByText('Morgan Manager')).toBeTruthy()
    // A missing file says so too, and can't be shown in a folder it isn't in.
    const missing = within(rows[3])
    expect(missing.getByText('Missing')).toBeTruthy()
    expect(missing.getByText('Top of the folder')).toBeTruthy()
    expect((missing.getByRole('button', { name: 'Show Old letter.docx in its folder' }) as HTMLButtonElement).disabled).toBe(true)
    // The count and size are of the files that are there; the missing megabyte is left out.
    expect(screen.getByText('3 files · 400 KB')).toBeTruthy()
    expect(screen.getByText(`Folder: ${CLIENT_FOLDER}`)).toBeTruthy()
    expect(screen.queryByTestId('files-notice')).toBeNull()
  })

  it('adds files to the sub-folder chosen, says what was added and what wasn’t, and reads the list again', async () => {
    const success = vi.spyOn(toast, 'success')
    const warning = vi.spyOn(toast, 'warning')
    const bridge = installBridge(
      table({
        'files.list': () => ok(clientFiles()),
        'files.add': () =>
          ok({
            added: [
              { id: 5, fileName: 'P60.pdf', subFolder: 'Tax', sizeBytes: 10, already: null },
              { id: 6, fileName: 'SA302 (2).pdf', subFolder: 'Tax', sizeBytes: 12, already: null }
            ],
            skipped: [{ name: 'setup.exe', reason: 'Programs aren’t kept in a client’s folder.' }],
            cancelled: false
          })
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    const where = (await screen.findByRole('combobox', { name: 'Where new files go' })) as HTMLSelectElement
    expect([...where.options].map((o) => o.textContent)).toEqual(['General', 'Accounts', 'Tax', 'Payroll', 'Correspondence', 'Identity document (sealed)'])
    expect(where.selectedOptions[0].textContent).toBe('General')
    await user.selectOptions(where, 'Tax')
    await user.click(screen.getByRole('button', { name: 'Add files' }))
    await waitFor(() => expect(success).toHaveBeenCalledWith('2 files added', { description: 'P60.pdf, SA302 (2).pdf' }))
    expect(warning).toHaveBeenCalledWith('setup.exe wasn’t added', { description: 'Programs aren’t kept in a client’s folder.' })
    // The client and the sub-folder by name: never a path.
    expect(callsTo(bridge, 'files.add')).toEqual([{ clientId: CLIENT, subFolder: 'Tax' }])
    await waitFor(() => expect(callsTo(bridge, 'files.list').length).toBeGreaterThan(1))
  })

  it('adds an identity document sealed, with no sub-folder, and says nothing when the dialog was closed', async () => {
    const success = vi.spyOn(toast, 'success')
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles()), 'files.add': () => ok({ added: [], skipped: [], cancelled: true }) }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Where new files go' }), 'Identity document (sealed)')
    await user.click(screen.getByRole('button', { name: 'Add files' }))
    await waitFor(() => expect(callsTo(bridge, 'files.add')).toEqual([{ clientId: CLIENT, sealAs: 'identity' }]))
    expect(success).not.toHaveBeenCalled()
  })

  it('says in the main process’s words why files couldn’t be added', async () => {
    const error = vi.spyOn(toast, 'error')
    installBridge(table({ 'files.list': () => ok(clientFiles()), 'files.add': () => refuse('conflict', 'Make the folder again first.') }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Add files' }))
    await waitFor(() => expect(error).toHaveBeenCalledWith('The files couldn’t be added', { description: 'Make the folder again first.' }))
  })

  it('opens a file by its record when its row is chosen, and says when it was shown in its folder instead', async () => {
    const info = vi.spyOn(toast, 'info')
    const error = vi.spyOn(toast, 'error')
    let answer: unknown = ok({ shownInFolder: false })
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles({ files: [file({ id: 4, fileName: 'Macro.xlsm', extension: 'xlsm' })] })), 'files.open': () => answer }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    // The row itself is what opens it, by click or by Enter, under the name "Open …".
    const open = await screen.findByRole('row', { name: 'Open Macro.xlsm' })
    await user.click(open)
    await waitFor(() => expect(callsTo(bridge, 'files.open')).toEqual([{ id: 4 }]))
    expect(info).not.toHaveBeenCalled()
    answer = ok({ shownInFolder: true })
    await user.click(open)
    await waitFor(() => expect(info).toHaveBeenCalledWith('Macro.xlsm is shown in its folder', expect.objectContaining({ description: expect.stringContaining('nothing is ever run by mistake') })))
    answer = refuse('not_found', 'Macro.xlsm is missing from the client’s folder. It may have been moved or deleted outside the app.')
    await user.click(open)
    await waitFor(() => expect(error).toHaveBeenCalledWith('Macro.xlsm couldn’t be opened', { description: 'Macro.xlsm is missing from the client’s folder. It may have been moved or deleted outside the app.' }))
  })

  it('shows a file in its folder, and opens the client’s folder, each by its record', async () => {
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles({ files: [file({ id: 4 })] })), 'files.show': () => ok(undefined), 'files.openFolder': () => ok(undefined) }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Show Accounts 2026.pdf in its folder' }))
    await waitFor(() => expect(callsTo(bridge, 'files.show')).toEqual([{ id: 4 }]))
    // Showing it is not opening it: the row's own click was not taken.
    expect(callsTo(bridge, 'files.open')).toEqual([])
    await user.click(screen.getByRole('button', { name: 'Open the folder' }))
    await waitFor(() => expect(callsTo(bridge, 'files.openFolder')).toEqual([{ clientId: CLIENT }]))
  })

  it('says there are no files yet, with what to do', async () => {
    installBridge(table({ 'files.list': () => ok(clientFiles()) }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('No files yet')).toBeTruthy()
    expect(screen.getByText(/drop them here or paste them/)).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(button('Add files')).toBeTruthy()
  })

  it('says it is loading, then what went wrong, in the client file’s own words', async () => {
    let answer: unknown = new Promise(() => undefined)
    installBridge(table({ 'files.list': () => answer }))
    const first = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('Loading the files…')).toBeTruthy()
    first.unmount()
    answer = refuse('forbidden', 'Not one of your clients.')
    const second = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('Not one of your clients')).toBeTruthy()
    second.unmount()
    answer = refuse('internal', 'Something went wrong.')
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('The files couldn’t be loaded')).toBeTruthy()
    answer = ok(clientFiles())
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No files yet')).toBeTruthy()
  })

  it('can’t add while AETERNA CRM is read-only, and can still open the folder', async () => {
    const bridge = installBridge(
      table({
        'licence.status': () => ok(licenceStatus({ state: 'expired', readOnly: true, validUntil: '2026-10-01', graceEndsOn: '2026-10-04', daysRemaining: 0, periodDays: 0, licensedTo: 'Alder & Birch LLP' })),
        'files.list': () => ok(clientFiles()),
        'files.add': () => ok({ added: [], skipped: [], cancelled: true }),
        'files.openFolder': () => ok(undefined)
      })
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await screen.findByRole('button', { name: 'Add files' })
    // The button is drawn again once the licence has been read, so it is looked for each time.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add files' }).getAttribute('aria-disabled')).toBe('true'))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Add files' }))
    // Its words are hidden in a narrow window, where the icon alone is shown: the name is on the button itself.
    expect(screen.getByRole('button', { name: 'Open the folder' }).getAttribute('aria-label')).toBe('Open the folder')
    await user.click(screen.getByRole('button', { name: 'Open the folder' }))
    await waitFor(() => expect(callsTo(bridge, 'files.openFolder')).toHaveLength(1))
    expect(callsTo(bridge, 'files.add')).toEqual([])
  })
})

describe('the Files tab, when something stands between this PC and the client’s folder', () => {
  it('says no place is chosen yet: a partner is sent to Settings, anyone else is told who chooses', async () => {
    installBridge(table({ 'files.list': () => ok(clientFiles({ location: 'unset', folder: null })) }), 'partner')
    const asPartner = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('Client folders have no place yet')).toBeTruthy()
    expect(notice().textContent).toContain('Choose where they are kept in Settings → Client folders.')
    expect(notice().textContent).toContain('Until then a file can only be added sealed, as an identity document.')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open Settings' }))
    expect(useRouter.getState().location).toMatchObject({ id: 'settings', params: { section: 'clientFolders' } })
    // The folder isn't there to open, and no path is shown.
    expect((screen.getByRole('button', { name: 'Open the folder' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByText(/^Folder:/)).toBeNull()
    asPartner.unmount()

    installBridge(table({ 'files.list': () => ok(clientFiles({ location: 'unset', folder: null })) }), 'manager')
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('Client folders have no place yet')).toBeTruthy()
    expect(notice().textContent).toContain('A partner chooses where client folders are kept.')
    expect(button('Open Settings')).toBeNull()
  })

  it.each([
    ['unconnected', 'This PC isn’t connected to the client folders', 'Connect it in Settings → Client folders.'],
    ['mismatch', 'The folder this PC is connected to isn’t the practice’s client folders', 'Settings → Client folders says why, and connects this PC to the right folder.']
  ] as const)('says this PC is %s: a manager is sent to Settings, a member of staff is told who connects it', async (location, title, step) => {
    const answer = table({ 'files.list': () => ok(clientFiles({ location, folder: { name: 'ALD001 Alder Ltd', state: 'made' }, files: [file()] })) })
    installBridge(answer, 'manager')
    const asManager = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText(title)).toBeTruthy()
    expect(notice().textContent).toContain(step)
    expect(button('Open Settings')).toBeTruthy()
    // The list is still what the index holds.
    expect(screen.getByText('Accounts 2026.pdf')).toBeTruthy()
    asManager.unmount()

    installBridge(answer, 'staff')
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText(title)).toBeTruthy()
    expect(notice().textContent).toContain('A manager or a partner connects this PC.')
    expect(button('Open Settings')).toBeNull()
  })

  it('says the place can’t be reached, keeps the list, and looks again on Try again', async () => {
    let reachable = false
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles(reachable ? { files: [file()] } : { location: 'unreachable', folder: { name: 'ALD001 Alder Ltd', state: 'made' }, files: [file()] })) }), 'staff')
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('The client folders can’t be reached just now')).toBeTruthy()
    expect(notice().textContent).toContain('The list below is what the last scan found.')
    expect(screen.getByText('Accounts 2026.pdf')).toBeTruthy()
    reachable = true
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByTestId('files-notice')).toBeNull())
    expect(callsTo(bridge, 'files.list')).toHaveLength(2)
  })

  it.each([
    ['isn’t made yet', null, 'This client’s folder isn’t made yet', 'It is made with their first file, at the next scan, or now.'],
    ['isn’t made yet, by its record', { name: 'ALD001 Alder Ltd', state: 'not_made' as const }, 'This client’s folder isn’t made yet', 'It is made with their first file, at the next scan, or now.'],
    ['is missing', { name: 'ALD001 Alder Ltd', state: 'missing' as const }, 'This client’s folder is missing', 'ALD001 Alder Ltd wasn’t found in the client folders.']
  ])('says the client’s folder %s, and makes it when asked', async (_what, folder, title, words) => {
    const success = vi.spyOn(toast, 'success')
    let made = false
    const bridge = installBridge(
      table({
        'files.list': () => ok(clientFiles(made ? {} : { folder })),
        'files.makeFolder': () => {
          made = true
          return ok({ name: 'ALD001 Alder Ltd', state: 'made', path: CLIENT_FOLDER })
        }
      }),
      'staff'
    )
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText(title)).toBeTruthy()
    expect(notice().textContent).toContain(words)
    expect((screen.getByRole('button', { name: 'Open the folder' }) as HTMLButtonElement).disabled).toBe(true)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Make the folder' }))
    await waitFor(() => expect(screen.queryByTestId('files-notice')).toBeNull())
    expect(callsTo(bridge, 'files.makeFolder')).toEqual([{ clientId: CLIENT }])
    expect(success).toHaveBeenCalledWith('The folder is made', { description: 'ALD001 Alder Ltd' })
    expect((screen.getByRole('button', { name: 'Open the folder' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('says why the folder couldn’t be made, in the main process’s words', async () => {
    const error = vi.spyOn(toast, 'error')
    installBridge(table({ 'files.list': () => ok(clientFiles({ folder: null })), 'files.makeFolder': () => refuse('conflict', 'Something else in the client folders already has that name.') }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Make the folder' }))
    await waitFor(() => expect(error).toHaveBeenCalledWith('The folder couldn’t be made', { description: 'Something else in the client folders already has that name.' }))
    expect(screen.getByTestId('files-notice')).toBeTruthy()
  })
})

describe('the Files tab: search, groups and order (P11.52a)', () => {
  /** Five files across two folders, the top of the folder and the app's store, with tags and notes to search. */
  const FIVE = [
    file({ id: 1, fileName: 'Accounts 2026.pdf', tags: [11], note: 'Signed by both directors', sizeBytes: 300, modifiedAt: '2026-12-10T10:00:00.000Z' }),
    file({ id: 2, fileName: 'Trial balance.xlsx', extension: 'xlsx', tags: [41], sizeBytes: 100, modifiedAt: '2026-11-02T10:00:00.000Z' }),
    file({ id: 3, fileName: 'accounts draft.docx', extension: 'docx', subFolder: 'Tax', folder: 'Tax', sizeBytes: 300, modifiedAt: null }),
    file({ id: 4, fileName: 'Loose letter.docx', extension: 'docx', subFolder: null, folder: '', sizeBytes: 200, modifiedAt: '2026-12-01T10:00:00.000Z' }),
    file({ id: 5, fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', documentId: 90, sizeBytes: 50, modifiedAt: '2026-12-10T12:00:00.000Z' })
  ]
  const open = async (): Promise<ReturnType<typeof userEvent.setup>> => {
    installBridge(table({ 'files.list': () => ok(clientFiles({ files: FIVE })) }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await screen.findByRole('table', { name: 'Files' })
    return userEvent.setup()
  }
  /** The files shown, top to bottom, by the names of their rows, across every table drawn. */
  const shown = (): string[] => screen.getAllByRole('row').flatMap((row) => (row.getAttribute('aria-label')?.startsWith('Open ') ? [row.getAttribute('aria-label')!.slice('Open '.length)] : []))
  const sorted = (sort: FileSort | null): string[] => sortFiles(FIVE, sort).map((f) => f.fileName)
  const search = (): HTMLElement => screen.getByRole('searchbox', { name: 'Search this client’s files' })

  it('offers no search and no grouping while the client has no file', async () => {
    installBridge(table({ 'files.list': () => ok(clientFiles()) }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    expect(await screen.findByText('No files yet')).toBeTruthy()
    expect(screen.queryByRole('searchbox')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Group the files' })).toBeNull()
  })

  it('shows the files in name order, case aside, in one table with no heading', async () => {
    await open()
    expect(shown()).toEqual(['Accounts 2026.pdf', 'accounts draft.docx', 'Loose letter.docx', 'Passport.jpg', 'Trial balance.xlsx'])
    expect(shown()).toEqual(sorted(null))
    expect(screen.getAllByRole('table')).toHaveLength(1)
    expect(screen.getByRole('radio', { name: 'No groups' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText('5 files · 950 bytes')).toBeTruthy()
  })

  it('cuts the list down as each key is pressed: every word, in the name, the note or a tag, and says how many of how many', async () => {
    const user = await open()
    await user.type(search(), 'acc')
    expect(shown()).toEqual(['Accounts 2026.pdf', 'accounts draft.docx'])
    expect(screen.getByText('2 of 5 files')).toBeTruthy()
    // A second word, found in the first file's note.
    await user.type(search(), ' DIRECTORS')
    expect(shown()).toEqual(['Accounts 2026.pdf'])
    expect(screen.getByText('1 of 5 files')).toBeTruthy()
    // A tag's name: Signed is the trial balance's tag, and in the accounts' note.
    await user.clear(search())
    await user.type(search(), 'signed')
    expect(shown()).toEqual(['Accounts 2026.pdf', 'Trial balance.xlsx'])
    // Cleared, every file is back, and the count is the whole list's again; spaces alone are no search.
    await user.clear(search())
    expect(shown()).toHaveLength(5)
    expect(screen.getByText('5 files · 950 bytes')).toBeTruthy()
    await user.type(search(), '   ')
    expect(shown()).toHaveLength(5)
    expect(screen.getByText('5 files · 950 bytes')).toBeTruthy()
  })

  it('says so when no file matches, in the words typed, and keeps the search box and the grouping there', async () => {
    const user = await open()
    await user.type(search(), '  zebra ')
    expect(screen.getByText('No files match')).toBeTruthy()
    expect(screen.getByText('No file of this client’s has “zebra” in its name, its note or a tag.')).toBeTruthy()
    expect(screen.getByText('0 of 5 files')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(search()).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Group the files' })).toBeTruthy()
  })

  it('groups by folder under headings with their counts, a table to each, and searches inside the groups', async () => {
    const user = await open()
    await user.click(screen.getByRole('radio', { name: 'By folder' }))
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Top of the folder · 1 file', 'Accounts · 2 files', 'Tax · 1 file', 'Sealed in the app · 1 file'])
    expect(screen.getAllByRole('table').map((t) => t.querySelector('caption')?.textContent)).toEqual(['Files: Top of the folder', 'Files: Accounts', 'Files: Tax', 'Files: Sealed in the app'])
    expect(shown()).toEqual(['Loose letter.docx', 'Accounts 2026.pdf', 'Trial balance.xlsx', 'accounts draft.docx', 'Passport.jpg'])
    // A group with nothing left by the search goes.
    await user.type(search(), 'accounts')
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual(['Accounts · 1 file', 'Tax · 1 file'])
  })

  it('groups by tag, by type and by month', async () => {
    const user = await open()
    const headings = (): Array<string | null> => screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    await user.click(screen.getByRole('radio', { name: 'By tag' }))
    expect(headings()).toEqual(['Category / Accounts · 1 file', 'Year end pack / Signed · 1 file', 'No tags · 3 files'])
    await user.click(screen.getByRole('radio', { name: 'By type' }))
    expect(headings()).toEqual(['Documents · 2 files', 'Spreadsheets · 1 file', 'PDFs · 1 file', 'Pictures · 1 file'])
    await user.click(screen.getByRole('radio', { name: 'By month' }))
    expect(headings()).toEqual(['December 2026 · 3 files', 'November 2026 · 1 file', 'No date · 1 file'])
    await user.click(screen.getByRole('radio', { name: 'No groups' }))
    expect(screen.queryByRole('heading', { level: 4 })).toBeNull()
    expect(screen.getAllByRole('table')).toHaveLength(1)
  })

  it.each([
    ['File', 'name'],
    ['Folder', 'folder'],
    ['Size', 'size'],
    ['Modified', 'modified'],
    ['Added', 'added']
  ] as const)('sorts by %s as sortFiles has it, upwards, downwards and back to name order', async (heading, by) => {
    const user = await open()
    const press = (): Promise<void> => user.click(within(screen.getByRole('columnheader', { name: new RegExp(`^${heading}`) })).getByRole('button'))
    await press()
    expect(shown()).toEqual(sorted({ by, direction: 'asc' }))
    await press()
    expect(shown()).toEqual(sorted({ by, direction: 'desc' }))
    await press()
    expect(shown()).toEqual(sorted(null))
  })

  it('sorts every group’s table by the one heading pressed', async () => {
    const user = await open()
    await user.click(screen.getByRole('radio', { name: 'By type' }))
    const [documents] = screen.getAllByRole('table')
    await user.click(within(within(documents).getByRole('columnheader', { name: /^Size/ })).getByRole('button'))
    // Each table says it is sorted by size, and the documents stand smallest first.
    for (const each of screen.getAllByRole('table')) expect(within(each).getByRole('columnheader', { name: /^Size/ }).getAttribute('aria-sort')).toBe('ascending')
    expect(shown().slice(0, 2)).toEqual(['Loose letter.docx', 'accounts draft.docx'])
    await user.click(within(within(screen.getAllByRole('table')[1]).getByRole('columnheader', { name: /^Size/ })).getByRole('button'))
    for (const each of screen.getAllByRole('table')) expect(within(each).getByRole('columnheader', { name: /^Size/ }).getAttribute('aria-sort')).toBe('descending')
    expect(shown().slice(0, 2)).toEqual(['accounts draft.docx', 'Loose letter.docx'])
  })
})

describe('the Files tab: ticked files (P11.53)', () => {
  const THREE = [
    file({ id: 1, fileName: 'Accounts 2026.pdf', tags: [11] }),
    file({ id: 2, fileName: 'Bank letter.docx', extension: 'docx', subFolder: 'Tax', folder: 'Tax' }),
    file({ id: 3, fileName: 'Cash book.xlsx', extension: 'xlsx', tags: [11, 41] })
  ]
  const open = async (over: Record<string, Answer> = {}): Promise<{ user: ReturnType<typeof userEvent.setup>; bridge: ReturnType<typeof installBridge> }> => {
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles({ files: THREE })), ...over }))
    renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await screen.findByRole('table', { name: 'Files' })
    return { user: userEvent.setup(), bridge }
  }
  const tick = (name: string): HTMLInputElement => screen.getByRole('checkbox', { name: `Tick: Open ${name}` }) as HTMLInputElement
  const bar = (): HTMLElement | null => screen.queryByRole('region', { name: 'Ticked files' })

  it('gives each row a tick box and shows no bar until one is ticked', async () => {
    const { user, bridge } = await open()
    expect(THREE.map((f) => tick(f.fileName).checked)).toEqual([false, false, false])
    expect(bar()).toBeNull()
    await user.click(tick('Bank letter.docx'))
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    await user.click(tick('Cash book.xlsx'))
    expect(within(bar()!).getByText('2 files ticked')).toBeTruthy()
    // Ticking a file opens nothing.
    expect(callsTo(bridge, 'files.open')).toEqual([])
    // Unticked one by one, the bar goes with the last.
    await user.click(tick('Bank letter.docx'))
    await user.click(tick('Cash book.xlsx'))
    expect(bar()).toBeNull()
  })

  it('ticks every row shown with the heading’s box, and unticks them all from the bar', async () => {
    const { user } = await open()
    await user.click(screen.getByRole('checkbox', { name: 'Tick every row' }))
    expect(within(bar()!).getByText('3 files ticked')).toBeTruthy()
    expect(THREE.map((f) => tick(f.fileName).checked)).toEqual([true, true, true])
    await user.click(within(bar()!).getByRole('button', { name: 'Untick all' }))
    expect(bar()).toBeNull()
    expect(THREE.map((f) => tick(f.fileName).checked)).toEqual([false, false, false])
  })

  it('keeps the ticks while the search and the grouping change, and counts a ticked file the search has hidden', async () => {
    const { user } = await open()
    await user.click(tick('Accounts 2026.pdf'))
    await user.click(tick('Bank letter.docx'))
    await user.type(screen.getByRole('searchbox', { name: 'Search this client’s files' }), 'bank')
    expect(screen.queryByRole('checkbox', { name: 'Tick: Open Accounts 2026.pdf' })).toBeNull()
    expect(within(bar()!).getByText('2 files ticked')).toBeTruthy()
    await user.clear(screen.getByRole('searchbox', { name: 'Search this client’s files' }))
    expect(tick('Accounts 2026.pdf').checked).toBe(true)
    // Grouped, each table's own box ticks its own rows, and what was ticked elsewhere stays.
    await user.click(screen.getByRole('radio', { name: 'By folder' }))
    expect(tick('Accounts 2026.pdf').checked).toBe(true)
    const accounts = screen.getByRole('table', { name: 'Files: Accounts' })
    await user.click(within(accounts).getByRole('checkbox', { name: 'Tick every row' }))
    expect(THREE.map((f) => tick(f.fileName).checked)).toEqual([true, true, true])
    await user.click(within(accounts).getByRole('checkbox', { name: 'Untick every row' }))
    expect(THREE.map((f) => tick(f.fileName).checked)).toEqual([false, true, false])
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
  })

  it('opens the tag picker for the ticked files from the bar, and sends them all at Apply, in the list’s order', async () => {
    const { user, bridge } = await open({ 'files.tag': () => ok({ files: 2, put: 1, takenOff: 0 }) })
    // Ticked last first: the picker still gets them as the list has them.
    await user.click(tick('Cash book.xlsx'))
    await user.click(tick('Accounts 2026.pdf'))
    await user.click(within(bar()!).getByRole('button', { name: 'Tags…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Tags' })
    expect(within(dialog).getByText('2 files')).toBeTruthy()
    // Both carry Accounts; only the cash book carries Signed.
    expect((within(dialog).getByRole('checkbox', { name: 'Accounts' }) as HTMLInputElement).checked).toBe(true)
    expect((within(dialog).getByRole('checkbox', { name: 'Signed' }) as HTMLInputElement).indeterminate).toBe(true)
    expect(within(dialog).getByText('On 1 of the 2 files')).toBeTruthy()
    await user.click(within(dialog).getByRole('checkbox', { name: 'Signed' }))
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Tags' })).toBeNull())
    expect(callsTo(bridge, 'files.tag')).toEqual([{ ids: [1, 3], add: [41] }])
    // The ticks are still there for the next thing to do with them.
    expect(within(bar()!).getByText('2 files ticked')).toBeTruthy()
  })

  it('no longer counts a ticked file once the list no longer has it', async () => {
    let gone = false
    const { user } = await open({ 'files.list': () => ok(clientFiles({ location: gone ? 'ready' : 'unreachable', files: gone ? THREE.slice(0, 2) : THREE })) })
    await user.click(tick('Bank letter.docx'))
    await user.click(tick('Cash book.xlsx'))
    expect(within(bar()!).getByText('2 files ticked')).toBeTruthy()
    gone = true
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText('Cash book.xlsx')).toBeNull())
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
  })

  it('drops the ticks when the tab is shown another client', async () => {
    installBridge(table({ 'files.list': (req) => ok(clientFiles({ files: (req as { clientId: number }).clientId === CLIENT ? THREE : [file({ id: 1, fileName: 'Another client’s.pdf' })] })) }))
    renderWithApp(<TwoClients />)
    const user = userEvent.setup()
    await screen.findByRole('table', { name: 'Files' })
    await user.click(tick('Accounts 2026.pdf'))
    expect(within(bar()!).getByText('1 file ticked')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'The next client' }))
    // The other client's file has the same record number in this made-up data, and still isn't ticked.
    expect(await screen.findByText('Another client’s.pdf')).toBeTruthy()
    expect(tick('Another client’s.pdf').checked).toBe(false)
    expect(bar()).toBeNull()
  })
})

describe('the Files tab kept live (P11.56)', () => {
  const TWO = [file({ id: 1, fileName: 'Accounts 2026.pdf' }), file({ id: 2, fileName: 'Bank letter.docx', extension: 'docx', subFolder: 'Tax', folder: 'Tax' })]
  const FOUND = file({ id: 3, fileName: 'Found by the scan.pdf' })
  const AT = '2026-12-29T12:00:00.000Z'
  /** The tab on a list that has one more file once `more.now` is set, with the way to send the tab an event. */
  const open = async (): Promise<{ user: ReturnType<typeof userEvent.setup>; reads: () => number; changed: (clientIds: number[] | null) => void; more: { now: boolean }; unmount: () => void }> => {
    const more = { now: false }
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles({ files: more.now ? [...TWO, FOUND] : TWO })) }))
    const send = hearEvents(bridge)
    const { unmount } = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await screen.findByRole('table', { name: 'Files' })
    const reads = (): number => callsTo(bridge, 'files.list').filter((req) => (req as { clientId: number }).clientId === CLIENT).length
    return { user: userEvent.setup(), reads, changed: (clientIds) => act(() => send('files.changed', { clientIds, at: AT })), more, unmount }
  }
  /** Lets a read that was started finish, or shows that none was. */
  const settle = (): Promise<void> => act(async () => void (await new Promise((done) => setTimeout(done, 0))))
  const focus = (): void => act(() => void window.dispatchEvent(new Event('focus')))

  it('reads the list again when the main process says this client’s files changed, and shows the new file', async () => {
    const { reads, changed, more } = await open()
    expect(reads()).toBe(1)
    more.now = true
    changed([3, CLIENT, 12])
    expect(await screen.findByText('Found by the scan.pdf')).toBeTruthy()
    expect(reads()).toBe(2)
  })

  it('reads again when the event names no client, and not when it names only others', async () => {
    const { reads, changed, more } = await open()
    more.now = true
    changed([3, 12])
    changed([])
    await settle()
    expect(reads()).toBe(1)
    expect(screen.queryByText('Found by the scan.pdf')).toBeNull()
    changed(null)
    expect(await screen.findByText('Found by the scan.pdf')).toBeTruthy()
    expect(reads()).toBe(2)
  })

  it('keeps the ticks, the search and an open dialog through a re-read', async () => {
    const { user, changed, more } = await open()
    await user.click(screen.getByRole('checkbox', { name: 'Tick: Open Bank letter.docx' }))
    await user.type(screen.getByRole('searchbox', { name: 'Search this client’s files' }), 'a')
    await user.click(screen.getByRole('button', { name: 'Change Accounts 2026.pdf' }))
    const dialog = await screen.findByRole('dialog', { name: 'File' })
    await user.type(within(dialog).getByRole('textbox', { name: /Note/ }), 'Half written')
    more.now = true
    changed([CLIENT])
    expect(await screen.findByText('Found by the scan.pdf')).toBeTruthy()
    // The same dialog, with what was typed into it.
    expect(screen.getByRole('dialog', { name: 'File' })).toBe(dialog)
    expect((within(dialog).getByRole('textbox', { name: /Note/ }) as HTMLTextAreaElement).value).toBe('Half written')
    expect((screen.getByRole('searchbox', { name: 'Search this client’s files', hidden: true }) as HTMLInputElement).value).toBe('a')
    expect((screen.getByRole('checkbox', { name: 'Tick: Open Bank letter.docx', hidden: true }) as HTMLInputElement).checked).toBe(true)
    expect(within(screen.getByRole('region', { name: 'Ticked files', hidden: true })).getByText('1 file ticked')).toBeTruthy()
  })

  it('reads again when the window comes back to the front, at most once in five seconds', async () => {
    vi.useFakeTimers({ toFake: ['performance'] })
    const { reads, more } = await open()
    more.now = true
    focus()
    expect(await screen.findByText('Found by the scan.pdf')).toBeTruthy()
    expect(reads()).toBe(2)
    // Back and forth between two windows: nothing more is read for five seconds.
    focus()
    vi.advanceTimersByTime(4_999)
    focus()
    await settle()
    expect(reads()).toBe(2)
    // The five seconds are counted from the read, not from the last time the window came back.
    vi.advanceTimersByTime(1)
    focus()
    await settle()
    expect(reads()).toBe(3)
    // And that read starts them again.
    vi.advanceTimersByTime(4_999)
    focus()
    await settle()
    expect(reads()).toBe(3)
  })

  it('goes by the client it is shown now', async () => {
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles({ files: TWO })) }))
    const send = hearEvents(bridge)
    const readsFor = (clientId: number): number => callsTo(bridge, 'files.list').filter((req) => (req as { clientId: number }).clientId === clientId).length
    renderWithApp(<TwoClients />)
    await screen.findByRole('table', { name: 'Files' })
    await userEvent.setup().click(screen.getByRole('button', { name: 'The next client' }))
    await waitFor(() => expect(readsFor(CLIENT + 1)).toBe(1))
    await settle()
    act(() => send('files.changed', { clientIds: [CLIENT], at: AT }))
    await settle()
    expect([readsFor(CLIENT), readsFor(CLIENT + 1)]).toEqual([1, 1])
    act(() => send('files.changed', { clientIds: [CLIENT + 1], at: AT }))
    await settle()
    expect([readsFor(CLIENT), readsFor(CLIENT + 1)]).toEqual([1, 2])
    focus()
    await settle()
    expect([readsFor(CLIENT), readsFor(CLIENT + 1)]).toEqual([1, 3])
  })

  it('reads the tags again with the list, and listens no longer once the tab has gone', async () => {
    const added = vi.spyOn(window, 'addEventListener')
    const removed = vi.spyOn(window, 'removeEventListener')
    const bridge = installBridge(table({ 'files.list': () => ok(clientFiles({ files: TWO })) }))
    const send = hearEvents(bridge)
    const { unmount } = renderWithApp(<ClientFilesTab clientId={CLIENT} />)
    await screen.findByRole('table', { name: 'Files' })
    act(() => send('files.changed', { clientIds: [CLIENT], at: AT }))
    await settle()
    expect(callsTo(bridge, 'fileTags.list')).toHaveLength(2)
    expect(callsTo(bridge, 'files.list')).toEqual([{ clientId: CLIENT }, { clientId: CLIENT }])
    unmount()
    act(() => send('files.changed', { clientIds: [CLIENT], at: AT }))
    act(() => void window.dispatchEvent(new Event('focus')))
    await settle()
    expect(callsTo(bridge, 'files.list')).toHaveLength(2)
    expect(callsTo(bridge, 'fileTags.list')).toHaveLength(2)
    // The window is no longer listened to: every listener the tab put on it for its return was taken off.
    const listeners = added.mock.calls.filter(([type]) => type === 'focus').map(([, listener]) => listener)
    expect(listeners.length).toBeGreaterThan(0)
    for (const listener of listeners) expect(removed.mock.calls.some(([type, taken]) => type === 'focus' && taken === listener)).toBe(true)
  })
})
