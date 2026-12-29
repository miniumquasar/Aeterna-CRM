// @vitest-environment jsdom
/**
 * P11.53c: the move dialog for many files, opened from the bar's Move… on
 * the Files tab with files ticked, against a stand-in API: a move within the
 * client, a move to another client into that client's own sub-folders,
 * sealed and missing files left out with why, nothing that can be moved, a
 * file that stayed with its reason, a name that got a number, refusals, and
 * the list read again. Made-up clients, folders and files only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientFile } from '@shared/contracts/files'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { WHY_MISSING, WHY_SEALED } from '@renderer/screens/files/useMoveDialog'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, SUB_FOLDERS, TAGS, type Answer, type FakeBridge } from './kit'

const CLIENT = 7
/** The other client's own folders: one made outside the app comes first, so General is not simply the first. */
const THEIRS = ['Bank', ...SUB_FOLDERS]
const OTHER = { id: 9, code: 'BIR002', name: 'Birch & Co', type: 'limited_company', status: 'active', noLonger: null, matchedOn: null, sameName: false }

/** Two files in Accounts, one in Tax, a sealed one and a missing one. */
const FILES: ClientFile[] = [
  file({ id: 1, fileName: 'Accounts 2026.pdf' }),
  file({ id: 2, fileName: 'Bank letter.docx', extension: 'docx' }),
  file({ id: 3, fileName: 'Computation.xlsx', extension: 'xlsx', subFolder: 'Tax', folder: 'Tax' }),
  file({ id: 4, fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', documentId: 90 }),
  file({ id: 5, fileName: 'Old letter.docx', extension: 'docx', state: 'missing', missingSince: '2026-12-20T08:00:00.000Z' })
]

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

type Opened = { bridge: FakeBridge; user: ReturnType<typeof userEvent.setup>; dialog: HTMLElement }

/** The tab with the five files, those named ticked, and the move dialog opened from the bar. */
async function openOn(names: string[], over: Record<string, Answer> = {}): Promise<Opened> {
  const bridge = installBridge({
    'fileTags.list': () => ok(TAGS),
    'files.list': (req) => ok((req as { clientId: number }).clientId === OTHER.id ? clientFiles({ subFolders: THEIRS }) : clientFiles({ files: FILES })),
    'files.move': (req) => {
      const { ids, subFolder, clientId } = req as { ids: number[]; subFolder: string; clientId?: number }
      return ok({ moved: ids.map((id) => ({ id, fileName: FILES.find((f) => f.id === id)?.fileName ?? '', subFolder, clientId: clientId ?? CLIENT })), notMoved: [] })
    },
    'clients.search': () => ok([OTHER]),
    ...over
  })
  renderWithApp(<ClientFilesTab clientId={CLIENT} />)
  const user = userEvent.setup()
  await screen.findByRole('table', { name: 'Files' })
  for (const name of names) await user.click(screen.getByRole('checkbox', { name: `Tick: Open ${name}` }))
  await user.click(within(screen.getByRole('region', { name: 'Ticked files' })).getByRole('button', { name: 'Move…' }))
  return { bridge, user, dialog: await screen.findByRole('dialog', { name: 'Move files' }) }
}

const gone = (): Promise<void> => waitFor(() => expect(screen.queryByRole('dialog', { name: 'Move files' })).toBeNull())
const folder = (dialog: HTMLElement, name = 'Folder'): HTMLSelectElement => within(dialog).getByRole('combobox', { name: new RegExp(`^${name}`) }) as HTMLSelectElement
const rows = (dialog: HTMLElement, list: string): Array<string | null> => within(within(dialog).getByRole('list', { name: list })).getAllByRole('listitem').map((row) => row.textContent)

describe('the move dialog for many files', () => {
  it('moves the ticked files to a sub-folder of the client’s, in one call, says so, closes and has the list read again', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await openOn(['Bank letter.docx', 'Accounts 2026.pdf'])
    expect(within(o.dialog).getByText('2 files')).toBeTruthy()
    // Every file can move, so nothing is said to stay.
    expect(within(o.dialog).queryByTestId('move-left-out')).toBeNull()
    // No folder stands chosen: the client's sub-folders follow the empty choice.
    expect([...folder(o.dialog).options].map((option) => option.textContent)).toEqual(['Choose a folder…', ...SUB_FOLDERS])
    expect(folder(o.dialog).value).toBe('')
    const lists = callsTo(o.bridge, 'files.list').length
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    await gone()
    // The files by their records, in the list's order; the folder by its name; no client named.
    expect(callsTo(o.bridge, 'files.move')).toEqual([{ ids: [1, 2], subFolder: 'Tax' }])
    expect(success).toHaveBeenCalledWith('2 files moved', { description: 'To Tax' })
    await waitFor(() => expect(callsTo(o.bridge, 'files.list').length).toBeGreaterThan(lists))
  })

  it('says one file as one file', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await openOn(['Computation.xlsx'])
    expect(within(o.dialog).getByText('Computation.xlsx')).toBeTruthy()
    await o.user.selectOptions(folder(o.dialog), 'General')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move the file' }))
    await gone()
    expect(callsTo(o.bridge, 'files.move')).toEqual([{ ids: [3], subFolder: 'General' }])
    expect(success).toHaveBeenCalledWith('File moved', { description: 'To General' })
  })

  it('asks for a folder before it sends anything', async () => {
    const o = await openOn(['Accounts 2026.pdf', 'Bank letter.docx'])
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    expect(await within(o.dialog).findByText('Choose the folder they go in.')).toBeTruthy()
    expect(folder(o.dialog).getAttribute('aria-invalid')).toBe('true')
    expect(callsTo(o.bridge, 'files.move')).toEqual([])
    // Choosing one takes the message away.
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    expect(within(o.dialog).queryByText('Choose the folder they go in.')).toBeNull()
  })

  it('says before anything is sent which files lie in no folder, with why, and leaves them out', async () => {
    const o = await openOn(['Accounts 2026.pdf', 'Bank letter.docx', 'Passport.jpg', 'Old letter.docx'])
    expect(within(o.dialog).getByText('4 files')).toBeTruthy()
    expect(within(o.dialog).getByText('2 of these 4 files will be moved. These 2 stay as they are:')).toBeTruthy()
    expect(rows(o.dialog, 'Files that can’t be moved')).toEqual([`Old letter.docx${WHY_MISSING}`, `Passport.jpg${WHY_SEALED}`])
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    await gone()
    expect(callsTo(o.bridge, 'files.move')).toEqual([{ ids: [1, 2], subFolder: 'Tax' }])
  })

  it('says one file that stays as one', async () => {
    const o = await openOn(['Accounts 2026.pdf', 'Passport.jpg'])
    expect(within(o.dialog).getByText('1 of these 2 files will be moved. This one stays as it is:')).toBeTruthy()
    expect(within(o.dialog).getByRole('button', { name: 'Move the file' })).toBeTruthy()
  })

  it('offers no Move when none of the files can be moved, only Done', async () => {
    const many = await openOn(['Passport.jpg', 'Old letter.docx'])
    expect(within(many.dialog).getByText('None of these 2 files can be moved:')).toBeTruthy()
    expect(rows(many.dialog, 'Files that can’t be moved')).toHaveLength(2)
    expect(within(many.dialog).queryByRole('combobox')).toBeNull()
    expect(within(many.dialog).queryByRole('checkbox')).toBeNull()
    expect(within(many.dialog).queryByRole('button', { name: /^Move/ })).toBeNull()
    await many.user.click(within(many.dialog).getByRole('button', { name: 'Done' }))
    await gone()
    expect(callsTo(many.bridge, 'files.move')).toEqual([])
    cleanup()

    const one = await openOn(['Passport.jpg'])
    expect(within(one.dialog).getByText('This file can’t be moved:')).toBeTruthy()
    expect(rows(one.dialog, 'Files that can’t be moved')).toEqual([`Passport.jpg${WHY_SEALED}`])
  })

  it('moves the files to another client: the client by its id, into one of that client’s own sub-folders', async () => {
    const success = vi.spyOn(toast, 'success')
    const o = await openOn(['Accounts 2026.pdf', 'Computation.xlsx'])
    await o.user.click(within(o.dialog).getByRole('checkbox', { name: /Move to another client/ }))
    // No folder is offered until a client is chosen, and Move says to choose one.
    expect(within(o.dialog).queryByRole('combobox', { name: /^Folder/ })).toBeNull()
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    expect(await within(o.dialog).findByText('Choose the client to move them to.')).toBeTruthy()
    expect(callsTo(o.bridge, 'files.move')).toEqual([])
    await o.user.type(within(o.dialog).getByRole('combobox', { name: /Client to move them to/ }), 'bir')
    await o.user.click(await within(o.dialog).findByRole('option', { name: /Birch & Co/ }))
    expect(callsTo(o.bridge, 'clients.search').at(-1)).toMatchObject({ query: 'bir', excludeId: CLIENT })
    // That client's own folders, and General standing chosen wherever it is in the list.
    const there = await within(o.dialog).findByRole('combobox', { name: /^Folder there/ })
    await waitFor(() => expect([...(there as HTMLSelectElement).options].map((option) => option.textContent)).toEqual(['Choose a folder…', ...THEIRS]))
    expect((there as HTMLSelectElement).value).toBe('General')
    await o.user.selectOptions(there, 'Bank')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    await gone()
    expect(callsTo(o.bridge, 'files.move')).toEqual([{ ids: [1, 3], subFolder: 'Bank', clientId: OTHER.id }])
    expect(success).toHaveBeenCalledWith('2 files moved', { description: 'To Birch & Co’s Bank folder' })
  })

  it('goes back to the client’s own folders, with none chosen, when Move to another client is unticked', async () => {
    const o = await openOn(['Accounts 2026.pdf', 'Bank letter.docx'])
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    await o.user.click(within(o.dialog).getByRole('checkbox', { name: /Move to another client/ }))
    await o.user.click(within(o.dialog).getByRole('checkbox', { name: /Move to another client/ }))
    expect(folder(o.dialog).value).toBe('')
    expect([...folder(o.dialog).options].map((option) => option.textContent)).toEqual(['Choose a folder…', ...SUB_FOLDERS])
  })

  it('stays open to say which files stayed where they were, in the main process’s words, and how many moved', async () => {
    const ALREADY = 'The file is already in that sub-folder.'
    const OPEN = 'The file couldn’t be moved (EBUSY). If it is open in a program, close it there, then try again.'
    const success = vi.spyOn(toast, 'success')
    const o = await openOn(['Accounts 2026.pdf', 'Bank letter.docx', 'Computation.xlsx'], {
      'files.move': () =>
        ok({
          moved: [{ id: 1, fileName: 'Accounts 2026.pdf', subFolder: 'Tax', clientId: CLIENT }],
          notMoved: [
            { id: 2, name: 'Bank letter.docx', reason: OPEN },
            { id: 3, name: 'Computation.xlsx', reason: ALREADY }
          ]
        })
    })
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 3 files' }))
    const after = await screen.findByRole('dialog', { name: 'Move files' })
    expect(await within(after).findByText('1 of 3 files moved to Tax')).toBeTruthy()
    expect(within(after).getByText('These 2 files are where they were:')).toBeTruthy()
    expect(rows(after, 'Files that were not moved')).toEqual([`Bank letter.docx${OPEN}`, `Computation.xlsx${ALREADY}`])
    // Nothing took a number, so that list isn't drawn; the fields have given way to what happened.
    expect(within(after).queryByRole('list', { name: 'Files that took a number' })).toBeNull()
    expect(within(after).queryByRole('combobox')).toBeNull()
    expect(success).not.toHaveBeenCalled()
    await o.user.click(within(after).getByRole('button', { name: 'Done' }))
    await gone()
    expect(callsTo(o.bridge, 'files.move')).toHaveLength(1)
  })

  it('says when no file moved at all, and one that stayed as one', async () => {
    const o = await openOn(['Computation.xlsx'], { 'files.move': () => ok({ moved: [], notMoved: [{ id: 3, name: 'Computation.xlsx', reason: 'The file is already in that sub-folder.' }] }) })
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move the file' }))
    const after = await screen.findByRole('dialog', { name: 'Move files' })
    expect(await within(after).findByText('No file was moved')).toBeTruthy()
    expect(within(after).getByText('This file is where it was:')).toBeTruthy()
  })

  it('stays open to say which files took a number because their name was taken where they went', async () => {
    const o = await openOn(['Accounts 2026.pdf', 'Bank letter.docx'], {
      'files.move': () =>
        ok({
          moved: [
            { id: 1, fileName: 'Accounts 2026 (2).pdf', subFolder: 'Bank', clientId: OTHER.id },
            { id: 2, fileName: 'Bank letter.docx', subFolder: 'Bank', clientId: OTHER.id }
          ],
          notMoved: []
        })
    })
    await o.user.click(within(o.dialog).getByRole('checkbox', { name: /Move to another client/ }))
    await o.user.type(within(o.dialog).getByRole('combobox', { name: /Client to move them to/ }), 'bir')
    await o.user.click(await within(o.dialog).findByRole('option', { name: /Birch & Co/ }))
    await o.user.selectOptions(await within(o.dialog).findByRole('combobox', { name: /^Folder there/ }), 'Bank')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    const after = await screen.findByRole('dialog', { name: 'Move files' })
    expect(await within(after).findByText('2 of 2 files moved to Birch & Co’s Bank folder')).toBeTruthy()
    expect(within(after).getByText('A file of this name was already there, so this one took a number:')).toBeTruthy()
    // The name it had, and the name it has now; the file that kept its name isn't listed.
    expect(rows(after, 'Files that took a number')).toEqual(['Accounts 2026.pdfNow Accounts 2026 (2).pdf'])
    expect(within(after).queryByRole('list', { name: 'Files that were not moved' })).toBeNull()
  })

  it('shows a refusal beside the field it names, or above the buttons, and stays on its fields', async () => {
    const NO_FOLDER = 'That folder is no longer there. Choose another.'
    let refusal: unknown = refuse('conflict', NO_FOLDER, 'subFolder')
    const o = await openOn(['Accounts 2026.pdf', 'Bank letter.docx'], { 'files.move': () => refusal })
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    expect(await within(o.dialog).findByText(NO_FOLDER)).toBeTruthy()
    expect(folder(o.dialog).getAttribute('aria-invalid')).toBe('true')
    refusal = refuse('invalid', 'Move at most 500 files at a time.')
    await o.user.click(within(o.dialog).getByRole('button', { name: 'Move 2 files' }))
    expect(await within(o.dialog).findByText('Move at most 500 files at a time.')).toBeTruthy()
    // The field's own message went when the move was tried again.
    expect(within(o.dialog).queryByText(NO_FOLDER)).toBeNull()
    expect(folder(o.dialog).value).toBe('Tax')
  })

  it('closes on Escape with nothing sent, and leaves the files ticked', async () => {
    const o = await openOn(['Accounts 2026.pdf', 'Bank letter.docx'])
    await o.user.selectOptions(folder(o.dialog), 'Tax')
    await o.user.keyboard('{Escape}')
    await gone()
    expect(callsTo(o.bridge, 'files.move')).toEqual([])
    expect(within(screen.getByRole('region', { name: 'Ticked files' })).getByText('2 files ticked')).toBeTruthy()
  })
})
