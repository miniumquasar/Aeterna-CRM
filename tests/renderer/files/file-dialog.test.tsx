// @vitest-environment jsdom
/**
 * P11.50b: the file dialog, opened from a row's Change on the Files tab
 * against a stand-in API: a rename, a note, a move within the client, a
 * rename with a move, a taken name refused beside its field, a file that
 * stayed where it was, a move to another client with that client's own
 * folders, a missing file and a sealed one (its category, and a partner's
 * Delete: P11.70a), the keyboard, and the list read again. Made-up clients, folders and files only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ClientFile } from '@shared/contracts/files'
import ClientFilesTab from '@renderer/screens/files/ClientFilesTab'
import { toast } from '@renderer/stores/toast'
import { callsTo, clientFiles, file, installBridge, ok, refuse, renderWithApp, SUB_FOLDERS, TAGS, type Answer, type FakeBridge } from './kit'

const CLIENT = 7
/** The other client's own folders: one made outside the app comes first, so General is not simply the first. */
const THEIRS = ['Bank', ...SUB_FOLDERS]
const OTHER = { id: 9, code: 'BIR002', name: 'Birch & Co', type: 'limited_company', status: 'active', noLonger: null, matchedOn: null, sameName: false }

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete window.aeterna
  window.sessionStorage.clear()
})

/** The tab with one file, and the dialog opened on it. */
async function openOn(one: Partial<ClientFile>, over: Record<string, Answer> = {}): Promise<{ bridge: FakeBridge; user: ReturnType<typeof userEvent.setup>; dialog: HTMLElement }> {
  const bridge = installBridge({
    'fileTags.list': () => ok(TAGS),
    'files.list': (req) => ok((req as { clientId: number }).clientId === OTHER.id ? clientFiles({ subFolders: THEIRS }) : clientFiles({ files: [file({ id: 4, ...one })] })),
    'files.update': (req) => {
      const { id, values } = req as { id: number; values: { fileName?: string; note?: string | null } }
      return ok({ id, fileName: values.fileName ?? one.fileName ?? 'Accounts 2026.pdf', note: values.note ?? null })
    },
    'files.move': (req) => {
      const { ids, subFolder, clientId } = req as { ids: number[]; subFolder: string; clientId?: number }
      return ok({ moved: ids.map((id) => ({ id, fileName: one.fileName ?? 'Accounts 2026.pdf', subFolder, clientId: clientId ?? CLIENT })), notMoved: [] })
    },
    'clients.search': () => ok([OTHER]),
    ...over
  })
  renderWithApp(<ClientFilesTab clientId={CLIENT} />)
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: `Change ${one.fileName ?? 'Accounts 2026.pdf'}` }))
  return { bridge, user, dialog: await screen.findByRole('dialog', { name: 'File' }) }
}

const gone = (): Promise<void> => waitFor(() => expect(screen.queryByRole('dialog', { name: 'File' })).toBeNull())

describe('the file dialog', () => {
  it('renames a file, sending the name alone, says so, closes and has the list read again', async () => {
    const success = vi.spyOn(toast, 'success')
    const { bridge, user, dialog } = await openOn({})
    const name = within(dialog).getByRole('textbox', { name: /File name/ }) as HTMLInputElement
    expect(name.value).toBe('Accounts 2026.pdf')
    // Change opens the dialog and nothing else: the row's own click, which opens the file, isn't reached.
    expect(callsTo(bridge, 'files.open')).toEqual([])
    // The dialog says which file it is about, starts in the name's box, and holds a note to the length the record takes.
    expect(within(dialog).getByText('Accounts 2026.pdf')).toBeTruthy()
    await waitFor(() => expect(document.activeElement).toBe(name))
    expect(within(dialog).getByRole('textbox', { name: /Note/ }).getAttribute('maxlength')).toBe('2000')
    expect(within(dialog).getByText(/The file is renamed in the client’s folder too/)).toBeTruthy()
    const lists = callsTo(bridge, 'files.list').length
    await user.clear(name)
    await user.type(name, '  Accounts 2026 signed.pdf ')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await gone()
    // Only what changed is sent, trimmed, for the file by its record.
    expect(callsTo(bridge, 'files.update')).toEqual([{ id: 4, values: { fileName: 'Accounts 2026 signed.pdf' } }])
    expect(callsTo(bridge, 'files.move')).toEqual([])
    expect(success).toHaveBeenCalledWith('File saved', { description: 'Accounts 2026 signed.pdf' })
    await waitFor(() => expect(callsTo(bridge, 'files.list').length).toBeGreaterThan(lists))
  })

  it('changes a note alone, and takes one away as none', async () => {
    const first = await openOn({})
    await first.user.type(within(first.dialog).getByRole('textbox', { name: /Note/ }), 'Signed by both directors')
    await first.user.click(within(first.dialog).getByRole('button', { name: 'Save' }))
    await gone()
    expect(callsTo(first.bridge, 'files.update')).toEqual([{ id: 4, values: { note: 'Signed by both directors' } }])
    cleanup()

    const second = await openOn({ note: 'Draft' })
    await second.user.clear(within(second.dialog).getByRole('textbox', { name: /Note/ }))
    await second.user.click(within(second.dialog).getByRole('button', { name: 'Save' }))
    await gone()
    expect(callsTo(second.bridge, 'files.update')).toEqual([{ id: 4, values: { note: null } }])
  })

  it('moves a file to another of the client’s folders, by the folder’s name, with nothing else sent', async () => {
    const success = vi.spyOn(toast, 'success')
    const { bridge, user, dialog } = await openOn({})
    const folder = within(dialog).getByRole('combobox', { name: 'Folder' }) as HTMLSelectElement
    // Where it is comes first and is what stands; its own folder isn't offered again.
    expect([...folder.options].map((o) => o.textContent)).toEqual(['Where it is: Accounts', 'General', 'Tax', 'Payroll', 'Correspondence'])
    expect(folder.selectedOptions[0].textContent).toBe('Where it is: Accounts')
    await user.selectOptions(folder, 'Tax')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await gone()
    expect(callsTo(bridge, 'files.update')).toEqual([])
    expect(callsTo(bridge, 'files.move')).toEqual([{ ids: [4], subFolder: 'Tax' }])
    expect(success).toHaveBeenCalledWith('File moved', { description: 'Accounts 2026.pdf is now in Tax' })
  })

  it('renames before it moves, and moves the file under its new name', async () => {
    const order: string[] = []
    const { bridge, user, dialog } = await openOn(
      {},
      {
        'files.update': () => (order.push('update'), ok({ id: 4, fileName: 'Final.pdf', note: null })),
        'files.move': () => (order.push('move'), ok({ moved: [{ id: 4, fileName: 'Final (2).pdf', subFolder: 'Tax', clientId: CLIENT }], notMoved: [] }))
      }
    )
    const success = vi.spyOn(toast, 'success')
    const name = within(dialog).getByRole('textbox', { name: /File name/ })
    await user.clear(name)
    await user.type(name, 'Final.pdf')
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Folder' }), 'Tax')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await gone()
    expect(order).toEqual(['update', 'move'])
    expect(callsTo(bridge, 'files.move')).toEqual([{ ids: [4], subFolder: 'Tax' }])
    // The name it has where it now is: a number was added there.
    expect(success).toHaveBeenCalledWith('File moved', { description: 'Final (2).pdf is now in Tax' })
  })

  it('shows a taken name beside its field in the main process’s words, moves nothing and stays open', async () => {
    const TAKEN = 'Something called Final.pdf is already in that folder. Choose another name.'
    const { bridge, user, dialog } = await openOn({}, { 'files.update': () => refuse('conflict', TAKEN, 'fileName') })
    const name = within(dialog).getByRole('textbox', { name: /File name/ })
    await user.clear(name)
    await user.type(name, 'Final.pdf')
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Folder' }), 'Tax')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText(TAKEN)).toBeTruthy()
    expect(name.getAttribute('aria-invalid')).toBe('true')
    expect(callsTo(bridge, 'files.move')).toEqual([])
    expect(screen.getByRole('dialog', { name: 'File' })).toBeTruthy()
  })

  it('shows a refusal that names no field above the buttons', async () => {
    const { user, dialog } = await openOn({}, { 'files.update': () => refuse('conflict', 'The client folders can’t be reached just now.') })
    await user.type(within(dialog).getByRole('textbox', { name: /Note/ }), 'x')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('The client folders can’t be reached just now.')).toBeTruthy()
  })

  it('says beside the folder why a file stayed where it was, and stays open', async () => {
    const WHY = 'Accounts 2026.pdf is open in a program. Close it there, then try again.'
    const success = vi.spyOn(toast, 'success')
    const { user, dialog } = await openOn({}, { 'files.move': () => ok({ moved: [], notMoved: [{ id: 4, name: 'Accounts 2026.pdf', reason: WHY }] }) })
    await user.selectOptions(within(dialog).getByRole('combobox', { name: 'Folder' }), 'Tax')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText(WHY)).toBeTruthy()
    // Beside the folder, not the name.
    expect(within(dialog).getByRole('combobox', { name: 'Folder' }).getAttribute('aria-invalid')).toBe('true')
    expect(within(dialog).getByRole('textbox', { name: /File name/ }).getAttribute('aria-invalid')).not.toBe('true')
    expect(success).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'File' })).toBeTruthy()
  })

  it('shows a move the main process refused: beside the folder it names, or above the buttons, and stays open', async () => {
    const NO_FOLDER = 'That folder is no longer there. Choose another.'
    const first = await openOn({}, { 'files.move': () => refuse('conflict', NO_FOLDER, 'subFolder') })
    await first.user.selectOptions(within(first.dialog).getByRole('combobox', { name: 'Folder' }), 'Tax')
    await first.user.click(within(first.dialog).getByRole('button', { name: 'Save' }))
    expect(await within(first.dialog).findByText(NO_FOLDER)).toBeTruthy()
    expect(within(first.dialog).getByRole('combobox', { name: 'Folder' }).getAttribute('aria-invalid')).toBe('true')
    cleanup()

    const second = await openOn({}, { 'files.move': () => refuse('forbidden', 'You can’t see that client.') })
    await second.user.selectOptions(within(second.dialog).getByRole('combobox', { name: 'Folder' }), 'Tax')
    await second.user.click(within(second.dialog).getByRole('button', { name: 'Save' }))
    expect(await within(second.dialog).findByText('You can’t see that client.')).toBeTruthy()
    expect(screen.getByRole('dialog', { name: 'File' })).toBeTruthy()
  })

  it('moves a file to another client: the client by its id, into one of that client’s own folders', async () => {
    const success = vi.spyOn(toast, 'success')
    const { bridge, user, dialog } = await openOn({})
    await user.click(within(dialog).getByRole('checkbox', { name: /Move to another client/ }))
    // No folder is offered until a client is chosen, and Save says to choose one.
    expect(within(dialog).queryByRole('combobox', { name: /Folder/ })).toBeNull()
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Choose the client to move it to.')).toBeTruthy()
    expect(callsTo(bridge, 'files.move')).toEqual([])
    await user.type(within(dialog).getByRole('combobox', { name: /Client to move it to/ }), 'bir')
    await user.click(await within(dialog).findByRole('option', { name: /Birch & Co/ }))
    // The search leaves this client out, and the folders offered are the other client's own.
    expect(callsTo(bridge, 'clients.search').at(-1)).toMatchObject({ query: 'bir', excludeId: CLIENT })
    const folder = (await within(dialog).findByRole('combobox', { name: 'Folder there' })) as HTMLSelectElement
    await waitFor(() => expect([...folder.options].map((o) => o.textContent)).toEqual(THEIRS))
    // It goes to General unless another folder is chosen, wherever General stands in the list.
    expect(folder.selectedOptions[0].textContent).toBe('General')
    await user.selectOptions(folder, 'Bank')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await gone()
    expect(callsTo(bridge, 'files.move')).toEqual([{ ids: [4], subFolder: 'Bank', clientId: OTHER.id }])
    expect(success).toHaveBeenCalledWith('File moved', { description: 'Accounts 2026.pdf is now in Birch & Co’s Bank folder' })
  })

  it('offers a missing file its note alone, and says why', async () => {
    const { bridge, user, dialog } = await openOn({ fileName: 'Old letter.docx', extension: 'docx', state: 'missing', missingSince: '2026-12-20T08:00:00.000Z' })
    expect(within(dialog).getByTestId('file-dialog-missing').textContent).toContain('can’t be renamed or moved until it is found again')
    expect(within(dialog).queryByRole('textbox', { name: /File name/ })).toBeNull()
    expect(within(dialog).queryByRole('combobox')).toBeNull()
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
    await user.type(within(dialog).getByRole('textbox', { name: /Note/ }), 'Asked the client for another copy')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await gone()
    expect(callsTo(bridge, 'files.update')).toEqual([{ id: 4, values: { note: 'Asked the client for another copy' } }])
  })

  describe('a sealed file', () => {
    const PASSPORT: Partial<ClientFile> = { fileName: 'Passport.jpg', extension: 'jpg', state: 'sealed', subFolder: null, folder: '', documentId: 90 }
    /** The client's stored documents: another one first, and the passport as this person may act on it. */
    const stored = (canDelete: boolean): Record<string, Answer> => ({
      'documents.list': () => ok({ documents: [{ id: 12, fileName: 'Lease.pdf', category: 'general', can: { change: true, delete: true } }, { id: 90, fileName: 'Passport.jpg', category: 'identity', can: { change: true, delete: canDelete } }] })
    })
    const under = (dialog: HTMLElement): Promise<HTMLSelectElement> => within(dialog).findByRole('combobox', { name: 'Stored under' }) as Promise<HTMLSelectElement>

    it('offers its name, its note and what it is stored under, and no folder: it lies in none', async () => {
      const { bridge, dialog } = await openOn(PASSPORT, stored(false))
      expect(within(dialog).getByRole('textbox', { name: /File name/ })).toBeTruthy()
      expect(within(dialog).getByText(/A sealed file is kept encrypted in the app/)).toBeTruthy()
      expect((await under(dialog)).selectedOptions[0].textContent).toBe('Identity (AML)')
      expect(callsTo(bridge, 'documents.list')).toEqual([{ clientId: CLIENT }])
      expect(within(dialog).getAllByRole('combobox')).toHaveLength(1)
      expect(within(dialog).queryByRole('checkbox')).toBeNull()
      // Only someone the store lets delete it is offered that.
      expect(within(dialog).queryByRole('button', { name: 'Delete the file' })).toBeNull()
    })

    it('changes what it is stored under, by the stored document, after its name', async () => {
      const success = vi.spyOn(toast, 'success')
      const order: string[] = []
      const { bridge, user, dialog } = await openOn(PASSPORT, {
        ...stored(false),
        'files.update': () => (order.push('files.update'), ok({ id: 4, fileName: 'Letter.jpg', note: null })),
        'documents.update': () => (order.push('documents.update'), ok({}))
      })
      await user.selectOptions(await under(dialog), 'Correspondence')
      const name = within(dialog).getByRole('textbox', { name: /File name/ })
      await user.clear(name)
      await user.type(name, 'Letter.jpg')
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))
      await gone()
      expect(order).toEqual(['files.update', 'documents.update'])
      expect(callsTo(bridge, 'documents.update')).toEqual([{ id: 90, values: { category: 'correspondence' } }])
      expect(success).toHaveBeenCalledWith('File saved', { description: 'Letter.jpg' })
    })

    it('changes that alone, and says a refusal beside it', async () => {
      const NO = 'The category isn’t one of the choices.'
      const refused = await openOn(PASSPORT, { ...stored(false), 'documents.update': () => refuse('invalid', NO, 'category') })
      await refused.user.selectOptions(await under(refused.dialog), 'VAT')
      await refused.user.click(within(refused.dialog).getByRole('button', { name: 'Save' }))
      expect(await within(refused.dialog).findByText(NO)).toBeTruthy()
      expect((await under(refused.dialog)).getAttribute('aria-invalid')).toBe('true')
      cleanup()

      const { bridge, user, dialog } = await openOn(PASSPORT, { ...stored(false), 'documents.update': () => ok({}) })
      await user.selectOptions(await under(dialog), 'VAT')
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))
      await gone()
      expect(callsTo(bridge, 'files.update')).toEqual([])
      expect(callsTo(bridge, 'documents.update')).toEqual([{ id: 90, values: { category: 'vat' } }])
    })

    it('sends nothing to the store when what it is stored under is as it was', async () => {
      const { bridge, user, dialog } = await openOn(PASSPORT, stored(true))
      const category = await under(dialog)
      await user.selectOptions(category, 'General')
      await user.selectOptions(category, 'Identity (AML)')
      await user.click(within(dialog).getByRole('button', { name: 'Save' }))
      await gone()
      expect(callsTo(bridge, 'documents.update')).toEqual([])
      expect(callsTo(bridge, 'files.update')).toEqual([])
    })

    it('is deleted by a partner once they have said so, and the list is read again', async () => {
      const success = vi.spyOn(toast, 'success')
      const { bridge, user, dialog } = await openOn(PASSPORT, { ...stored(true), 'documents.delete': () => ok(undefined) })
      await user.click(await within(dialog).findByRole('button', { name: 'Delete the file' }))
      const asked = await screen.findByRole('alertdialog', { name: 'Delete “Passport.jpg”?' })
      expect(asked.textContent).toContain('This can’t be undone')
      await user.click(within(asked).getByRole('button', { name: 'Cancel' }))
      expect(callsTo(bridge, 'documents.delete')).toEqual([])
      expect(screen.getByRole('dialog', { name: 'File' })).toBeTruthy()
      const lists = callsTo(bridge, 'files.list').length
      await user.click(within(dialog).getByRole('button', { name: 'Delete the file' }))
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete it' }))
      await gone()
      expect(callsTo(bridge, 'documents.delete')).toEqual([{ id: 90 }])
      expect(success).toHaveBeenCalledWith('File deleted', { description: 'Passport.jpg' })
      await waitFor(() => expect(callsTo(bridge, 'files.list').length).toBeGreaterThan(lists))
    })

    it('stays, with the reason, when the store won’t delete it', async () => {
      const KEPT = 'Another record keeps this document.'
      const { user, dialog } = await openOn(PASSPORT, { ...stored(true), 'documents.delete': () => refuse('conflict', KEPT) })
      await user.click(await within(dialog).findByRole('button', { name: 'Delete the file' }))
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete it' }))
      expect(await within(dialog).findByText(KEPT)).toBeTruthy()
    })
  })

  it('offers no Delete for a file in a folder, and asks nothing of the store', async () => {
    const { bridge, dialog } = await openOn({})
    expect(within(dialog).queryByRole('button', { name: 'Delete the file' })).toBeNull()
    expect(within(dialog).queryByRole('combobox', { name: 'Stored under' })).toBeNull()
    expect(callsTo(bridge, 'documents.list')).toEqual([])
  })

  it('asks for a name before it saves', async () => {
    const { bridge, user, dialog } = await openOn({})
    await user.clear(within(dialog).getByRole('textbox', { name: /File name/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Give the file a name.')).toBeTruthy()
    expect(callsTo(bridge, 'files.update')).toEqual([])
  })

  it('saves on Enter in the name’s box, and closes on Escape with nothing sent', async () => {
    const first = await openOn({})
    const name = within(first.dialog).getByRole('textbox', { name: /File name/ })
    await first.user.clear(name)
    await first.user.type(name, 'By keyboard.pdf{Enter}')
    await gone()
    expect(callsTo(first.bridge, 'files.update')).toEqual([{ id: 4, values: { fileName: 'By keyboard.pdf' } }])
    cleanup()

    const second = await openOn({})
    await second.user.type(within(second.dialog).getByRole('textbox', { name: /Note/ }), 'not kept')
    await second.user.keyboard('{Escape}')
    await gone()
    expect(callsTo(second.bridge, 'files.update')).toEqual([])
  })

  it('closes quietly when nothing was changed: nothing sent, nothing said', async () => {
    const success = vi.spyOn(toast, 'success')
    const { bridge, user, dialog } = await openOn({ note: 'As it was' })
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await gone()
    expect(callsTo(bridge, 'files.update')).toEqual([])
    expect(callsTo(bridge, 'files.move')).toEqual([])
    expect(success).not.toHaveBeenCalled()
  })
})
